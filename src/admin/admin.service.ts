import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { purgeUserFiles } from '../common/purge-user-files';
import { HELP_TEXT_RULES } from './help-text-rules';
import {
  DUPLICATE_QUESTION_RULES,
  EXACT_DUPLICATE_RULES,
  MISTITLED_QUESTION_RULES,
} from './duplicate-question-rules';
import { ATTACHED_UPLOAD_RULES } from './attached-upload-rules';
import { INLINE_ATTACHED_UPLOAD_RULES } from './inline-attached-upload-rules';
import {
  CURTAIN_ROOM_RULES,
  CURTAIN_OTHER_ROOMS_FINAL_ORDER,
} from './curtain-room-rules';
import {
  SECTION_HELP_CONTENT,
  TASK_HELP_CONTENT,
  QUESTION_HELP_CONTENT,
  toSlug,
} from '../../prisma/passport-help-content';

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(private readonly prisma: PrismaService) {}

  // Read-only lookup so a bulk delete can be reviewed before it runs — RDS
  // has no other query access from outside the VPC.
  async findUsersByEmailContains(
    substrings: string[],
  ): Promise<Array<{ id: string; email: string; firstName: string | null; lastName: string | null; isVerified: boolean; createdAt: Date }>> {
    return this.prisma.user.findMany({
      where: {
        OR: substrings.map((s) => ({
          email: { contains: s, mode: 'insensitive' as const },
        })),
      },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        isVerified: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  // Deletes accounts by email — everything owned by that user (passports,
  // founder number, OTPs, collaborator links, etc.) cascades via the
  // schema's onDelete: Cascade relations on User.
  async deleteUsersByEmail(
    emails: string[],
  ): Promise<{ deleted: string[]; notFound: string[] }> {
    const deleted: string[] = [];
    const notFound: string[] = [];
    for (const email of emails) {
      const user = await this.prisma.user.findUnique({ where: { email } });
      if (!user) {
        notFound.push(email);
        continue;
      }
      // Finding #10: purge the user's file bytes before the cascade
      // delete removes the rows that point at them (see deleteAccount in
      // profile.service.ts - same gap, same fix, here for the admin path).
      await purgeUserFiles(this.prisma, user.id);
      await this.prisma.user.delete({ where: { id: user.id } });
      deleted.push(email);
    }
    this.logger.log(
      `deleteUsersByEmail: deleted ${deleted.length}, not found ${notFound.length}`,
    );
    return { deleted, notFound };
  }

  // Deletes every Passport owned by one account without touching the
  // account itself - distinct from deleteUsersByEmail above, which removes
  // the whole account. Matches by ownerId, not passport id, so it's safe
  // to call against any environment.
  async deleteUserPassportsByEmail(email: string, dryRun: boolean) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new NotFoundException(`No account found for ${email}`);
    }

    const passports = await this.prisma.passport.findMany({
      where: { ownerId: user.id },
      select: { id: true },
    });
    const passportIds = passports.map((p) => p.id);

    if (dryRun) {
      return { dryRun: true, email, passportCount: passportIds.length, passportIds };
    }

    for (const id of passportIds) {
      await this.prisma.passport.delete({ where: { id } });
    }
    this.logger.log(
      `deleteUserPassportsByEmail: deleted ${passportIds.length} passport(s) owned by ${email}`,
    );
    return { dryRun: false, email, passportCount: passportIds.length, passportIds };
  }

  async listQuestionTemplateAnswers(questionTemplateId: string) {
    const rows = await this.prisma.passportQuestion.findMany({
      where: { questionTemplateId },
      select: {
        id: true,
        status: true,
        skipped: true,
        passportSectionTask: { select: { passportSection: { select: { passportId: true } } } },
        answer: { select: { answerText: true, answerJson: true, fileUrl: true } },
      },
    });
    return rows.map((r) => ({
      passportQuestionId: r.id,
      passportId: r.passportSectionTask.passportSection.passportId,
      status: r.status,
      skipped: r.skipped,
      answer: r.answer,
    }));
  }

  async listPropertyPassports(propertyId: string) {
    const passports = await this.prisma.passport.findMany({
      where: { propertyId },
      select: {
        id: true,
        status: true,
        type: true,
        createdAt: true,
        owner: { select: { id: true, email: true } },
        collaborators: {
          select: { id: true, user: { select: { id: true, email: true } } },
        },
        buyerAccesses: {
          select: { id: true, user: { select: { id: true, email: true } } },
        },
      },
    });
    return passports;
  }

  private async resolveUserOrThrow(email: string) {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) {
      throw new NotFoundException(`No account found for ${email}`);
    }
    return user;
  }

  async listUserOwnershipVerifications(email: string, propertyId?: string) {
    const user = await this.resolveUserOrThrow(email);
    return this.prisma.ownershipVerification.findMany({
      where: { userId: user.id, ...(propertyId ? { propertyId } : {}) },
      select: {
        id: true,
        propertyId: true,
        status: true,
        passportId: true,
        verifiedAt: true,
      },
    });
  }

  // OwnershipVerification has no FK cascade from Passport, so deleting a
  // user's passports (above) leaves a VERIFIED row behind, which keeps
  // getPassportStatus() reporting the property as claimed for that
  // user/property pair even with no passport left.
  async deleteUserOwnershipVerifications(
    email: string,
    propertyId: string | undefined,
    dryRun: boolean,
  ) {
    const user = await this.resolveUserOrThrow(email);
    const where = { userId: user.id, ...(propertyId ? { propertyId } : {}) };
    const rows = await this.prisma.ownershipVerification.findMany({
      where,
      select: { id: true, propertyId: true },
    });

    if (dryRun) {
      return { dryRun: true, email, count: rows.length, rows };
    }

    await this.prisma.ownershipVerification.deleteMany({ where });
    this.logger.log(
      `deleteUserOwnershipVerifications: deleted ${rows.length} row(s) for ${email}`,
    );
    return { dryRun: false, email, count: rows.length, rows };
  }

  // One-off (2026-12-09): fixes QuestionTemplate date-picker options whose
  // label promises a year-only picker ("Select year", "...in what year...")
  // but whose dateFormat is actually 'fullDate' or 'monthYear' - the same
  // mistyped-config bug found and fixed for solar_panels in a prior session,
  // then independently reported again against building_works. Matches by
  // content pattern (hasDate + label text), not by row id, so it's safe to
  // run against any environment's QuestionTemplate table and is a no-op once
  // applied. dryRun just reports what WOULD change.
  async fixYearDateFormats(
    dryRun: boolean,
  ): Promise<Array<{ sectionKey: string; taskKey: string; id: string; scope: string; before: any; after: any }>> {
    const qs = await this.prisma.questionTemplate.findMany();
    const changes: Array<{ sectionKey: string; taskKey: string; id: string; scope: string; before: any; after: any }> = [];

    const isMismatch = (o: any) =>
      o?.hasDate &&
      (o.dateFormat === 'fullDate' || o.dateFormat === 'monthYear') &&
      /year/i.test(o.label || '') &&
      !/month\s*(and|&)?\s*year/i.test(o.label || '');

    const fixOne = (o: any) => ({ ...o, dateFormat: 'year', datePlaceholder: 'Select year' });

    for (const q of qs) {
      if (Array.isArray(q.options) && q.options.some(isMismatch)) {
        const before = q.options;
        const after = q.options.map((o: any) => (isMismatch(o) ? fixOne(o) : o));
        changes.push({ sectionKey: q.sectionKey, taskKey: q.taskKey, id: q.id, scope: 'top-level', before, after });
        if (!dryRun) {
          await this.prisma.questionTemplate.update({ where: { id: q.id }, data: { options: after } });
        }
      }
      if (Array.isArray(q.parts)) {
        let anyPartChanged = false
        const newParts = q.parts.map((p: any) => {
          if (Array.isArray(p.options) && p.options.some(isMismatch)) {
            changes.push({
              sectionKey: q.sectionKey,
              taskKey: q.taskKey,
              id: q.id,
              scope: `part:${p.partKey}`,
              before: p.options,
              after: p.options.map((o: any) => (isMismatch(o) ? fixOne(o) : o)),
            })
            anyPartChanged = true
            return { ...p, options: p.options.map((o: any) => (isMismatch(o) ? fixOne(o) : o)) }
          }
          return p
        })
        if (anyPartChanged && !dryRun) {
          await this.prisma.questionTemplate.update({ where: { id: q.id }, data: { parts: newParts } })
        }
      }
    }
    return changes
  }

  // One-off (2026-12-10): applies a hand-authored library of "What is this"
  // helpText explanations to every QuestionTemplate (top-level and part)
  // that's missing one. Matches by content (sectionKey/taskKey/scope/title/
  // type), not row id, so it's safe on any environment. A top-level entry is
  // skipped if any sibling part already has helpText, since the frontend
  // (MultipartQuestion.vue's hasPartHelp) suppresses the task-level help box
  // in that case - writing it would be dead content. dryRun just reports.
  async applyHelpTextRules(
    dryRun: boolean,
  ): Promise<{ matched: number; unmatched: Array<{ sectionKey: string; taskKey: string; scope: string; title: string }> }> {
    const matchRule = (rule: (typeof HELP_TEXT_RULES)[number], entry: Record<string, string>) => {
      const m = rule.match;
      for (const key of ['sectionKey', 'taskKey', 'scope', 'title', 'type']) {
        if (m[key] !== undefined && m[key] !== (entry[key] ?? '')) return false;
      }
      return true;
    };

    const qs = await this.prisma.questionTemplate.findMany();
    let matched = 0;
    const unmatched: Array<{ sectionKey: string; taskKey: string; scope: string; title: string }> = [];

    for (const q of qs) {
      const parts = Array.isArray(q.parts) ? (q.parts as any[]) : null;
      const hasPartHelp = !!parts?.some((p) => (p.helpText || '').trim());

      if (!(q.helpText || '').trim() && !hasPartHelp) {
        const entry = { sectionKey: q.sectionKey, taskKey: q.taskKey, scope: 'top-level', title: q.title || '', type: q.type };
        const rule = HELP_TEXT_RULES.find((r) => matchRule(r, entry));
        if (rule) {
          matched++;
          if (!dryRun) await this.prisma.questionTemplate.update({ where: { id: q.id }, data: { helpText: rule.helpText } });
        } else {
          unmatched.push(entry);
        }
      }

      if (parts) {
        let newParts: any[] | null = null;
        for (let i = 0; i < parts.length; i++) {
          const p = parts[i];
          if ((p.helpText || '').trim()) continue;
          const entry = { sectionKey: q.sectionKey, taskKey: q.taskKey, scope: `part:${p.partKey}`, title: p.title || '', type: p.type };
          const rule = HELP_TEXT_RULES.find((r) => matchRule(r, entry));
          if (rule) {
            matched++;
            if (!dryRun) {
              if (!newParts) newParts = [...parts];
              newParts[i] = { ...newParts[i], helpText: rule.helpText };
            }
          } else {
            unmatched.push(entry);
          }
        }
        if (!dryRun && newParts) {
          await this.prisma.questionTemplate.update({ where: { id: q.id }, data: { parts: newParts } });
        }
      }
    }
    return { matched, unmatched };
  }

  // One-off (2026-12-10): Searches & Surveys restructure - Flood Search's
  // content is already covered by Environmental Search's own description, so
  // it's retired; "Mining / Local Risk Search" is renamed to the more
  // specific "Coal Mining Search" (the actual UK conveyancing term); and a
  // Chancel Search is added, since it wasn't covered at all. Idempotent -
  // each step only acts if its precondition still holds, so safe to re-run.
  async fixSearchesAndSurveys(dryRun: boolean): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    const flood = await this.prisma.questionTemplate.findFirst({ where: { sectionKey: 'searches', taskKey: 'flood_search' } });
    if (flood) {
      const unanswered = await this.prisma.passportQuestion.count({
        where: { questionTemplateId: flood.id, answer: { is: null } },
      });
      const answered = await this.prisma.passportQuestion.count({
        where: { questionTemplateId: flood.id, answer: { isNot: null } },
      });
      if (answered > 0) {
        actions.push(
          `SKIPPED delete of flood_search - ${answered} passport(s) have already answered it; needs manual review before removal`,
        );
      } else {
        actions.push(`delete flood_search template (and ${unanswered} empty placeholder row(s))`);
        if (!dryRun) {
          await this.prisma.passportQuestion.deleteMany({ where: { questionTemplateId: flood.id } });
          await this.prisma.questionTemplate.delete({ where: { id: flood.id } });
        }
      }
    } else {
      actions.push('flood_search already absent - nothing to delete');
    }

    const mining = await this.prisma.questionTemplate.findFirst({ where: { sectionKey: 'searches', taskKey: 'mining_risk_search' } });
    if (mining) {
      actions.push('rename mining_risk_search -> coal_mining_search');
      if (!dryRun) {
        await this.prisma.questionTemplate.update({
          where: { id: mining.id },
          data: {
            taskKey: 'coal_mining_search',
            title: 'Please upload your Coal Mining Search.',
            description:
              'Confirms whether the property is in a coal mining development area and flags any past or future mining-related ground risk.',
            helpText:
              'A Coal Mining Search checks whether the property sits in a coalfield area affected by past or future coal mining activity - things like shaft collapse, subsidence, or unrecorded mine workings. It is usually ordered through the Coal Authority and is standard practice in known coalfield regions of the UK (e.g. parts of Wales, the Midlands, Yorkshire, North East England).',
          },
        });
      }
    } else {
      const alreadyRenamed = await this.prisma.questionTemplate.findFirst({ where: { sectionKey: 'searches', taskKey: 'coal_mining_search' } });
      actions.push(alreadyRenamed ? 'mining_risk_search already renamed to coal_mining_search' : 'mining_risk_search not found (unexpected)');
    }

    const chancel = await this.prisma.questionTemplate.findFirst({ where: { sectionKey: 'searches', taskKey: 'chancel_search' } });
    if (!chancel) {
      actions.push('create chancel_search');
      if (!dryRun) {
        await this.prisma.questionTemplate.create({
          data: {
            sectionKey: 'searches',
            taskKey: 'chancel_search',
            order: 1,
            type: 'UPLOAD',
            title: 'Please upload your Chancel Search.',
            description: 'Confirms whether the property is affected by chancel repair liability.',
            helpText:
              "A Chancel Search checks whether the property falls within a parish where the owner could be liable to contribute to the upkeep of the local church's chancel (the area around the altar) - a historic, little-known liability that can run to tens of thousands of pounds if it applies. Most properties are unaffected, but lenders increasingly expect this check, and chancel repair liability indemnity insurance is cheap and commonly used where a risk is flagged.",
            helpContent: {
              disclaimer:
                'This content is for general educational purposes only - not legal advice. Always consult a qualified solicitor for guidance specific to your situation.',
              buyerGuidance:
                "A Chancel Search checks whether the property falls within the boundary of a parish where, under a centuries-old rule, the owner could be called on to contribute to the cost of repairing the local Church of England church's chancel (the area around the altar). It's a desktop search, costs roughly £20-£30, and comes back within days. Most properties come back clear. Where a risk is flagged, lenders will usually require either confirmation the liability has been formally released, or a one-off chancel repair liability indemnity insurance policy (cheap, typically under £100, and paid once rather than annually) before completion.",
              sellerGuidance:
                "This is the buyer's Chancel Repair Liability search, a desktop check against historic parish boundary records. You don't need to order this yourself. If you already hold a copy of a search or an indemnity policy from your own purchase, upload it here - it can speed things up and may avoid the buyer needing a fresh search or policy.",
            },
            readiness: [{ order: 1, milestone: 80, blockerTrigger: null, blocksPublication: 'no' }],
            points: 75,
          },
        });
      }
    } else {
      actions.push('chancel_search already exists');
    }

    return { actions };
  }

  // One-off (2026-12-10, client report): removes QuestionTemplate rows
  // duplicated at the same (sectionKey, taskKey, order) — a batch of rows
  // where the same question exists twice, once as the original
  // readiness-tracked row and once as a later "title: / description:"
  // split with readiness left null. Matched by exact content against
  // DUPLICATE_QUESTION_RULES, never by row id - a no-op anywhere the
  // duplicate doesn't exist (e.g. the personal/demo DB, which was never
  // affected). The readiness===null check disambiguates the handful of
  // rules whose drop/keep rows share a blank MULTIPART title.
  async fixDuplicateQuestions(
    dryRun: boolean,
  ): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    for (const rule of DUPLICATE_QUESTION_RULES) {
      const candidates = await this.prisma.questionTemplate.findMany({
        where: { sectionKey: rule.sectionKey, taskKey: rule.taskKey, order: rule.order },
      });
      const drop = candidates.find(
        (c) =>
          c.title === rule.dropTitle &&
          (c.description ?? null) === rule.dropDescription &&
          c.readiness === null,
      );
      const label = `${rule.sectionKey}/${rule.taskKey}::${rule.order}`;
      if (!drop) {
        actions.push(`${label}: duplicate already absent - nothing to do`);
        continue;
      }
      const answered = await this.prisma.passportQuestion.count({
        where: { questionTemplateId: drop.id, answer: { isNot: null } },
      });
      if (answered > 0) {
        actions.push(
          `${label}: SKIPPED - ${answered} passport(s) already answered the duplicate; needs manual review before removal`,
        );
        continue;
      }
      actions.push(`${label}: delete duplicate (keeping "${rule.keepTitle}")`);
      if (!dryRun) {
        await this.prisma.passportQuestion.deleteMany({ where: { questionTemplateId: drop.id } });
        await this.prisma.questionTemplate.delete({ where: { id: drop.id } });
      }
    }

    return { actions };
  }

  // Companion to fixDuplicateQuestions for the narrower "same content,
  // different order, both readiness-tracked" duplicate shape (see
  // EXACT_DUPLICATE_RULES) - removes the `dropOrder` row, keeping `keepOrder`.
  async fixExactDuplicateQuestions(
    dryRun: boolean,
  ): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    for (const rule of EXACT_DUPLICATE_RULES) {
      const drop = await this.prisma.questionTemplate.findFirst({
        where: {
          sectionKey: rule.sectionKey,
          taskKey: rule.taskKey,
          order: rule.dropOrder,
          title: rule.title,
          description: rule.description,
          type: rule.type as any,
        },
      });
      const label = `${rule.sectionKey}/${rule.taskKey}::${rule.dropOrder}`;
      if (!drop) {
        actions.push(`${label}: duplicate already absent - nothing to do`);
        continue;
      }
      const answered = await this.prisma.passportQuestion.count({
        where: { questionTemplateId: drop.id, answer: { isNot: null } },
      });
      if (answered > 0) {
        actions.push(
          `${label}: SKIPPED - ${answered} passport(s) already answered the duplicate; needs manual review before removal`,
        );
        continue;
      }
      actions.push(`${label}: delete duplicate (keeping order ${rule.keepOrder})`);
      if (!dryRun) {
        await this.prisma.passportQuestion.deleteMany({ where: { questionTemplateId: drop.id } });
        await this.prisma.questionTemplate.delete({ where: { id: drop.id } });
      }
    }

    return { actions };
  }

  // Blanks the stray top-level `title` on MULTIPART rows whose real label
  // lives in parts[0].title (see MISTITLED_QUESTION_RULES) - cosmetic
  // metadata cleanup, doesn't change what renders on screen.
  async fixMistitledQuestions(dryRun: boolean): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    for (const rule of MISTITLED_QUESTION_RULES) {
      const q = await this.prisma.questionTemplate.findFirst({
        where: { sectionKey: rule.sectionKey, taskKey: rule.taskKey, order: rule.order, title: rule.wrongTitle },
      });
      const label = `${rule.sectionKey}/${rule.taskKey}::${rule.order}`;
      const parts = Array.isArray(q?.parts) ? (q!.parts as any[]) : null;
      const firstPartTitle = parts?.[0]?.title;
      if (!q || firstPartTitle !== rule.firstPartTitle) {
        actions.push(`${label}: already fixed or content changed - nothing to do`);
        continue;
      }
      actions.push(`${label}: clear stray title "${rule.wrongTitle}" (real content is "${rule.firstPartTitle}")`);
      if (!dryRun) {
        await this.prisma.questionTemplate.update({ where: { id: q.id }, data: { title: '' } });
      }
    }

    return { actions };
  }

  // See attached-upload-rules.ts — inserts a real UPLOAD question right
  // after each trigger RADIO, wired via dependsOn so it only shows when the
  // trigger was answered "attached". Idempotent: skips a rule whose
  // follow-up already exists (matched by dependsOn.order + type, not row
  // id), so safe to re-run.
  async fixAttachedWithoutUpload(dryRun: boolean): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    for (const rule of ATTACHED_UPLOAD_RULES) {
      const label = `${rule.sectionKey}/${rule.taskKey}::${rule.triggerOrder}`;
      const siblings = await this.prisma.questionTemplate.findMany({
        where: { sectionKey: rule.sectionKey, taskKey: rule.taskKey },
      });

      // Matched by title only, not order: an earlier rule in this same loop
      // (processed in rule-array order, not sorted) may already have
      // inserted a follow-up after a lower order in this task, shifting
      // this trigger's order up - its title is the stable identifier.
      const trigger = siblings.find((s) => s.title === rule.triggerTitle);
      if (!trigger) {
        actions.push(`${label}: trigger question not found or content changed - skipped`);
        continue;
      }
      const triggerOrder = trigger.order;

      const already = siblings.find((s) => {
        const d = s.dependsOn as { order?: number; showOnValues?: string[] } | null;
        return s.type === 'UPLOAD' && d?.order === triggerOrder;
      });
      if (already) {
        actions.push(`${label}: upload follow-up already exists - nothing to do`);
        continue;
      }

      if (dryRun) {
        actions.push(`${label}: would insert UPLOAD follow-up "${rule.uploadTitle}" (dependsOn trigger="attached")`);
        continue;
      }

      // Make room right after the trigger — shift everything after it up by
      // one, highest order first so no two rows are momentarily equal.
      const toShift = siblings.filter((s) => s.order > triggerOrder).sort((a, b) => b.order - a.order);
      for (const row of toShift) {
        await this.prisma.questionTemplate.update({ where: { id: row.id }, data: { order: row.order + 1 } });
      }

      const created = await this.prisma.questionTemplate.create({
        data: {
          sectionKey: rule.sectionKey,
          taskKey: rule.taskKey,
          title: rule.uploadTitle,
          description: rule.uploadDescription,
          type: 'UPLOAD',
          order: triggerOrder + 1,
          points: 0,
          dependsOn: { order: triggerOrder, showOnValues: ['attached'] },
          readiness: [{ order: 1, milestone: 60, blockerTrigger: null, blocksPublication: 'no' }],
        },
      });

      // Retrofit onto existing passports that already have this task,
      // seeding the correct skipped state from each one's own already-saved
      // answer to the trigger question (same rule evaluateDependentQuestions
      // uses) so an existing "To follow"/"None" answer doesn't suddenly
      // surface a new, inapplicable upload ask.
      const taskInstances = await this.prisma.passportSectionTask.findMany({
        where: { key: rule.taskKey, passportSection: { key: rule.sectionKey } },
        select: { id: true },
      });
      let retrofitted = 0;
      for (const task of taskInstances) {
        const exists = await this.prisma.passportQuestion.findFirst({
          where: { passportSectionTaskId: task.id, questionTemplateId: created.id },
        });
        if (exists) continue;

        const triggerInstance = await this.prisma.passportQuestion.findFirst({
          where: { passportSectionTaskId: task.id, questionTemplateId: trigger.id },
          include: { answer: true },
        });
        const raw = triggerInstance?.answer?.answerJson ?? triggerInstance?.answer?.answerText;
        const values = this.normalizeAnswerValues(raw);
        const satisfied = values.includes('attached');

        await this.prisma.passportQuestion.create({
          data: {
            passportSectionTaskId: task.id,
            questionTemplateId: created.id,
            status: satisfied ? 'PENDING' : 'COMPLETED',
            skipped: !satisfied,
          },
        });
        retrofitted++;
      }

      actions.push(
        `${label}: inserted UPLOAD follow-up "${rule.uploadTitle}" (order ${rule.triggerOrder + 1}), retrofitted onto ${retrofitted} existing passport(s)`,
      );
    }

    return { actions };
  }

  // See inline-attached-upload-rules.ts — supersedes fixAttachedWithoutUpload
  // above with the inline-MULTIPART shape instead of a separate sibling
  // question, carrying forward any already-saved plain-string answer and
  // removing the now-redundant sibling this replaces.
  async convertAttachedToInlineUpload(dryRun: boolean): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    for (const rule of INLINE_ATTACHED_UPLOAD_RULES) {
      const label = `${rule.sectionKey}/${rule.taskKey}::"${rule.triggerTitle.slice(0, 40)}..."`;

      const trigger = await this.prisma.questionTemplate.findFirst({
        where: { sectionKey: rule.sectionKey, taskKey: rule.taskKey, title: rule.triggerTitle },
      });
      if (!trigger) {
        actions.push(`${label}: trigger not found or content changed - skipped`);
        continue;
      }
      if (trigger.type === 'MULTIPART') {
        actions.push(`${label}: already converted - nothing to do`);
        continue;
      }

      const siblings = await this.prisma.questionTemplate.findMany({
        where: { sectionKey: rule.sectionKey, taskKey: rule.taskKey },
      });
      const followup = siblings.find((s) => {
        const d = s.dependsOn as { order?: number } | null;
        return s.type === 'UPLOAD' && d?.order === trigger.order;
      });

      if (dryRun) {
        actions.push(
          `${label}: would convert to inline MULTIPART (conditional upload part)${followup ? `, removing separate follow-up (order ${followup.order})` : ''}`,
        );
        continue;
      }

      const originalOptions = trigger.options as any[];
      const originalHelpText = trigger.helpText;
      const originalTitle = trigger.title;

      const newParts = [
        {
          type: 'radio',
          order: 1,
          title: originalTitle,
          options: originalOptions,
          partKey: rule.partKey,
          helpText: originalHelpText,
        },
        {
          type: 'upload',
          order: 2,
          title: rule.uploadTitle,
          description: rule.uploadDescription,
          partKey: 'upload',
          conditionalOn: rule.partKey,
          showOnValues: ['attached'],
        },
      ];

      await this.prisma.questionTemplate.update({
        where: { id: trigger.id },
        data: {
          type: 'MULTIPART',
          title: '',
          options: Prisma.JsonNull,
          helpText: null,
          parts: newParts,
          readiness: [
            { order: 1, milestone: 60, blockerTrigger: null, blocksPublication: 'no' },
            { order: 2, milestone: 80, blockerTrigger: null, blocksPublication: 'no' },
          ],
        },
      });

      // Carry forward any already-saved plain-string RADIO answer into the
      // new { [partKey]: value } object shape the MULTIPART expects.
      const existingAnswers = await this.prisma.passportQuestion.findMany({
        where: { questionTemplateId: trigger.id },
        include: { answer: true },
      });
      let migrated = 0;
      for (const pq of existingAnswers) {
        if (!pq.answer) continue;
        const raw = pq.answer.answerJson ?? pq.answer.answerText;
        if (raw == null) continue;
        if (typeof raw === 'object' && !Array.isArray(raw) && raw[rule.partKey] !== undefined) continue;
        await this.prisma.questionAnswer.update({
          where: { passportQuestionId: pq.id },
          data: { answerJson: { [rule.partKey]: raw }, answerText: null },
        });
        migrated++;
      }

      // Remove the now-redundant separate follow-up this replaces - only
      // once confirmed it has no real answers of its own (a user may have
      // already uploaded a file to it before this conversion ran).
      let removedFollowup = false;
      let followupNote = '';
      if (followup) {
        const answeredFollowup = await this.prisma.passportQuestion.count({
          where: { questionTemplateId: followup.id, answer: { isNot: null } },
        });
        if (answeredFollowup === 0) {
          await this.prisma.passportQuestion.deleteMany({ where: { questionTemplateId: followup.id } });
          await this.prisma.questionTemplate.delete({ where: { id: followup.id } });
          removedFollowup = true;
        } else {
          followupNote = ` - WARNING: separate follow-up (order ${followup.order}) has ${answeredFollowup} real answer(s), left in place for manual review`;
        }
      }

      actions.push(
        `${label}: converted to inline MULTIPART, migrated ${migrated} existing answer(s)${removedFollowup ? ', removed separate follow-up' : followupNote}`,
      );
    }

    return { actions };
  }

  private normalizeAnswerValues(raw: any): string[] {
    if (raw == null) return [];
    if (typeof raw === 'string') return [raw];
    if (Array.isArray(raw)) return raw;
    if (typeof raw === 'object') {
      if (Array.isArray(raw.values)) return raw.values;
      if (typeof raw.value === 'string') return [raw.value];
    }
    return [];
  }

  // See curtain-room-rules.ts.
  async fixCurtainsRoomStructure(dryRun: boolean): Promise<{ actions: string[] }> {
    const actions: string[] = [];
    const sectionKey = 'fixturesAndFittings';
    const taskKey = 'curtains_and_curtain_rails';

    const rows = await this.prisma.questionTemplate.findMany({ where: { sectionKey, taskKey } });

    for (const rule of CURTAIN_ROOM_RULES) {
      const label = `${sectionKey}/${taskKey}::"${rule.gateTitle}"`;
      const gate = rows.find((r) => r.type === 'RADIO' && r.title === rule.gateTitle);
      const followup = rows.find((r) => {
        const parts = Array.isArray(r.parts) ? (r.parts as any[]) : null;
        return r.type === 'MULTIPART' && parts?.[0]?.title === rule.gateTitle;
      });

      if (!gate || !followup) {
        actions.push(`${label}: gate or follow-up not found - skipped`);
        continue;
      }

      const parts = followup.parts as any[];
      if (parts.length <= 2) {
        actions.push(`${label}: already fixed - nothing to do`);
        continue;
      }

      if (dryRun) {
        actions.push(
          `${label}: would strip embedded gate part, wire follow-up dependsOn to gate (order ${rule.gateFinalOrder}), reorder gate=${rule.gateFinalOrder}/follow-up=${rule.followupFinalOrder}`,
        );
        continue;
      }

      const newParts = parts
        .slice(1)
        .map((p, i) => ({ ...p, order: i + 1 }));

      await this.prisma.questionTemplate.update({
        where: { id: followup.id },
        data: {
          parts: newParts,
          dependsOn: { order: rule.gateFinalOrder, showOnValues: ['included', 'excluded'] },
          order: rule.followupFinalOrder,
        },
      });
      await this.prisma.questionTemplate.update({
        where: { id: gate.id },
        data: { order: rule.gateFinalOrder },
      });

      actions.push(
        `${label}: stripped embedded gate part, wired follow-up dependsOn to gate (order ${rule.gateFinalOrder}), reordered gate=${rule.gateFinalOrder}/follow-up=${rule.followupFinalOrder}`,
      );
    }

    const otherRooms = rows.find((r) => r.type === 'MULTIPART' && r.title === 'Other Rooms' && r.order !== 8);
    if (otherRooms && otherRooms.order !== CURTAIN_OTHER_ROOMS_FINAL_ORDER) {
      if (!dryRun) {
        await this.prisma.questionTemplate.update({
          where: { id: otherRooms.id },
          data: { order: CURTAIN_OTHER_ROOMS_FINAL_ORDER },
        });
      }
      actions.push(
        `${sectionKey}/${taskKey}::"Other Rooms": ${dryRun ? 'would reorder' : 'reordered'} to ${CURTAIN_OTHER_ROOMS_FINAL_ORDER}`,
      );
    }

    return { actions };
  }

  // Read-only: every FounderNumber row, for reviewing before a one-off
  // sequence reset — RDS has no other query access from outside the VPC.
  async listFounderNumbers(): Promise<
    Array<{ number: number; userEmail: string; passportId: string; assignedAt: Date }>
  > {
    const rows = await this.prisma.founderNumber.findMany({
      include: { user: { select: { email: true } } },
      orderBy: { number: 'asc' },
    });
    return rows.map((r) => ({
      number: r.number,
      userEmail: r.user.email,
      passportId: r.passportId,
      assignedAt: r.assignedAt,
    }));
  }

  // One-off: wipes every FounderNumber row and restarts the DB-native serial
  // at `restartAt`, so the next assignment is that number. Used once, right
  // after the FounderNumber model moved from one-per-user to
  // one-per-claimed-property, to reset the launch sequence — not meant to be
  // called again afterwards. `confirm` must literally be 'RESET-FOUNDER-SEQ'
  // so this can't be hit by an empty/misrouted POST.
  async resetFounderNumberSequence(
    restartAt: number,
    confirm: string,
  ): Promise<{ deletedRows: number; sequenceRestartedAt: number }> {
    if (confirm !== 'RESET-FOUNDER-SEQ') {
      throw new Error("confirm must be 'RESET-FOUNDER-SEQ'");
    }
    const { count } = await this.prisma.founderNumber.deleteMany({});
    await this.prisma.$executeRawUnsafe(
      `ALTER SEQUENCE "FounderNumber_number_seq" RESTART WITH ${restartAt}`,
    );
    this.logger.log(
      `resetFounderNumberSequence: deleted ${count} rows, restarted sequence at ${restartAt}`,
    );
    return { deletedRows: count, sequenceRestartedAt: restartAt };
  }

  // The only way any account ever becomes an admin — logged so there's an
  // audit trail of who was granted/revoked and when (security review
  // 2026-09-22, M6).
  async setAdminRole(
    email: string,
    isAdmin: boolean,
  ): Promise<{ email: string; isAdmin: boolean }> {
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (!user) throw new NotFoundException(`No account found for ${email}`);
    await this.prisma.user.update({ where: { email }, data: { isAdmin } });
    this.logger.warn(`setAdminRole: ${email} isAdmin=${isAdmin}`);
    return { email, isAdmin };
  }

  // Read-only: the live DB regularly diverges from prisma/seed.ts after
  // iterative admin-endpoint edits (personal vs. client production content
  // have drifted independently more than once), so content fixes are
  // written against what's actually here, not what the seed file says.
  async listQuestionTemplates(sectionKey: string, taskKey?: string) {
    return this.prisma.questionTemplate.findMany({
      where: { sectionKey, ...(taskKey ? { taskKey } : {}) },
      orderBy: [{ taskKey: 'asc' }, { order: 'asc' }],
    });
  }

  // One-off (2026-12-10, client report): the "How is the property heated?"
  // checkbox let "No central heating" be ticked alongside "Mains gas" etc at
  // the same time - contradictory data, and the UI had no way to express
  // "these are mutually exclusive". Marks that option `exclusive: true`;
  // CheckboxQuestion.vue clears every other pick when an exclusive option is
  // chosen (and vice versa). Matches by option value, not row id - safe on
  // any environment, no-op once applied.
  async fixCentralHeatingExclusive(
    dryRun: boolean,
  ): Promise<{ action: string }> {
    const q = await this.prisma.questionTemplate.findFirst({
      where: { sectionKey: 'services', taskKey: 'central_heating', order: 1 },
    });
    if (!q || !Array.isArray(q.options)) {
      return { action: 'services/central_heating order 1 not found — nothing to do' };
    }
    const options = q.options as any[];
    const target = options.find((o) => o.value === 'no_heating');
    if (!target) {
      return { action: '"no_heating" option not found — nothing to do' };
    }
    if (target.exclusive === true) {
      return { action: '"No central heating" is already exclusive — no-op' };
    }
    if (!dryRun) {
      const newOptions = options.map((o) =>
        o.value === 'no_heating' ? { ...o, exclusive: true } : o,
      );
      await this.prisma.questionTemplate.update({
        where: { id: q.id },
        data: { options: newOptions },
      });
    }
    return { action: 'marked "No central heating" exclusive' };
  }

  // One-off (2026-12-15): refresh helpContent for every section/question
  // (all sections except leasehold, already fixed via fixLeaseholdHelpContent
  // on 2026-12-14) from the corrected SECTION_HELP_CONTENT/TASK_HELP_CONTENT/
  // QUESTION_HELP_CONTENT constants in prisma/passport-help-content.ts.
  // Found the same bug patterns as leasehold: unfilled boilerplate templates
  // (boundaries, noticesAndProposals, alterationsAndPlanning,
  // guaranteesAndWarranties, environmental, services sellerGuidance),
  // misaligned buyerGuidance describing a different section's topic
  // (parking, otherCharges, occupiers, transactionInformation,
  // fixturesAndFittings), a duplicated generic boilerplate paragraph
  // bloating every ownershipProfile task/question's sellerGuidance, and a
  // QUESTION_HELP_CONTENT entry stored under a stray empty-string key that
  // never matched any real question. All fixed in passport-help-content.ts.
  // Unlike fixLeaseholdHelpContent, this compares individual fields rather
  // than JSON.stringify-ing the whole object, since Postgres JSONB does not
  // preserve key order and a naive whole-object comparison produced false
  // "needs update" positives even after a successful write.
  private helpContentDiffers(
    stored: Prisma.JsonValue | null,
    fresh: { sellerGuidance: string; buyerGuidance: string; disclaimer?: string } | null,
  ): boolean {
    if (!fresh) return stored !== null;
    if (stored === null || typeof stored !== 'object' || Array.isArray(stored)) return true;
    const s = stored as Record<string, unknown>;
    return (
      (s.sellerGuidance ?? null) !== fresh.sellerGuidance ||
      (s.buyerGuidance ?? null) !== fresh.buyerGuidance ||
      (s.disclaimer ?? null) !== (fresh.disclaimer ?? null)
    );
  }

  async fixAllHelpContent(dryRun: boolean): Promise<{ actions: string[] }> {
    const actions: string[] = [];

    const sections = await this.prisma.sectionTemplate.findMany({
      where: { key: { not: 'leasehold' } },
    });
    for (const section of sections) {
      const sectionHelp = SECTION_HELP_CONTENT[section.key];
      if (!sectionHelp) continue;
      const newHelpContent = {
        sellerGuidance: sectionHelp.sellerGuidance,
        buyerGuidance: sectionHelp.buyerGuidance,
        disclaimer: sectionHelp.disclaimer || null,
      };
      if (this.helpContentDiffers(section.helpContent, sectionHelp)) {
        actions.push(`SectionTemplate '${section.key}': helpContent updated`);
        if (!dryRun) {
          await this.prisma.sectionTemplate.update({
            where: { key: section.key },
            data: { helpContent: newHelpContent },
          });
        }
      }
    }

    const questions = await this.prisma.questionTemplate.findMany({
      where: { sectionKey: { not: 'leasehold' } },
    });
    for (const q of questions) {
      const titleSlug = q.title ? toSlug(q.title) : '';
      const questionKey = titleSlug ? `${q.sectionKey}.${q.taskKey}.${titleSlug}` : '';
      const questionHelp = questionKey ? QUESTION_HELP_CONTENT[questionKey] : undefined;
      const taskKey = `${q.sectionKey}.${q.taskKey}`;
      const taskHelp = TASK_HELP_CONTENT[taskKey];
      const helpData = questionHelp ?? taskHelp ?? null;
      const newHelpContent: Prisma.InputJsonValue | typeof Prisma.JsonNull = helpData
        ? { sellerGuidance: helpData.sellerGuidance, buyerGuidance: helpData.buyerGuidance, disclaimer: helpData.disclaimer || null }
        : Prisma.JsonNull;
      if (this.helpContentDiffers(q.helpContent, helpData)) {
        actions.push(`QuestionTemplate ${q.id} (${q.sectionKey}.${q.taskKey} / "${q.title}"): helpContent updated`);
        if (!dryRun) {
          await this.prisma.questionTemplate.update({ where: { id: q.id }, data: { helpContent: newHelpContent } });
        }
      }
    }

    return { actions };
  }
}
