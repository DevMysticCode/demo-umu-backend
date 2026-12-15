import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { PassportService } from '../passport/passport.service';
import { RewardsService } from '../rewards/rewards.service';
import { sectionBonusActionKey } from '../rewards/section-bonuses';
import { StampEvaluatorService } from '../rewards/stamp-evaluator';
import { FilesService } from '../files/files.service';
import { uploadsPathFrom, PUBLIC_BUCKETS } from '../common/storage';
import { rewriteAnswerFileUrls } from '../common/answer-files';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3002';

@Injectable()
export class TaskService {
  constructor(
    private prisma: PrismaService,
    private passportService: PassportService,
    private rewards: RewardsService,
    private stampEvaluator: StampEvaluatorService,
    private files: FilesService,
  ) {}

  // Same fix as passport.service.ts's resolveAnswerFileUrls (the "can't
  // view certificate" bug, Landlord Passport) — passport-docs and every
  // other upload bucket here is PRIVATE, so the raw /uploads/... path
  // this app ever stored 404s on its own. This endpoint (GET
  // /tasks/:id/questions, the per-task question list) was missed when
  // that fix went in, so a document uploaded through it showed its
  // filename but 404'd on view/download — found 25 Nov 2026 testing a
  // fresh upload end-to-end.
  private resolveFileUrl(url: string | null | undefined, viewerUserId: string): string | null | undefined {
    if (!url) return url;
    const uploadsPath = uploadsPathFrom(url);
    if (!uploadsPath) return url; // already a full non-uploads URL - leave as-is
    const bucket = uploadsPath.match(/^\/uploads\/([^/]+)\//)?.[1];
    if (!bucket || PUBLIC_BUCKETS.has(bucket)) return url;
    const relPath = uploadsPath.replace(/^\/uploads\//, '');
    return `${BASE_URL}${this.files.buildSignedUrl(relPath, viewerUserId)}`;
  }

  async getTaskQuestions(taskId: string, userId: string) {
    const task = await this.prisma.passportSectionTask.findUnique({
      where: { id: taskId },
      include: {
        passportSection: {
          include: {
            passport: {
              select: { ownerId: true },
            },
          },
        },
      },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // Check if user has access (owner or collaborator)
    const passportId = task.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(
      passportId,
      userId,
    );
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this task');
    }

    const questions = await this.prisma.passportQuestion.findMany({
      where: { passportSectionTaskId: taskId },
      include: {
        questionTemplate: {
          select: {
            id: true,
            title: true,
            description: true,
            instructionText: true,
            type: true,
            helpText: true,
            helpContent: true,
            helpVideoUrl: true,
            options: true,
            placeholder: true,
            displayMode: true,
            uploadInstruction: true,
            prewrittenTemplates: true,
            dateFields: true,
            parts: true,
            fields: true,
            autoSaveOn: true,
            repeatable: true,
            buttonText: true,
            scaleType: true,
            scaleMin: true,
            scaleMax: true,
            scaleStep: true,
            scaleFormat: true,
            scaleMaxLabel: true,
            externalLink: true,
            otherPlaceholder: true,
            points: true,
            dependsOn: true,
          },
        },
        answer: {
          select: {
            answerText: true,
            answerJson: true,
            fileUrl: true,
            prefillSource: true,
            prefillSourceDate: true,
            locked: true,
          },
        },
      },
      orderBy: {
        questionTemplate: {
          order: 'asc',
        },
      },
    });

    const transformedQuestions = questions.map((question) => ({
      id: question.id,
      templateId: question.questionTemplate.id,
      question: question.questionTemplate.title,
      description: question.questionTemplate.description,
      instructionText: question.questionTemplate.instructionText,
      type: question.questionTemplate.type,
      help: question.questionTemplate.helpText,
      helpContent: question.questionTemplate.helpContent ?? null,
      helpVideoUrl: question.questionTemplate.helpVideoUrl ?? null,
      options: question.questionTemplate.options,
      placeholder: question.questionTemplate.placeholder,
      display: question.questionTemplate.displayMode,
      uploadInstruction: question.questionTemplate.uploadInstruction,
      prewritten: question.questionTemplate.prewrittenTemplates,
      dateFields: question.questionTemplate.dateFields,
      parts: question.questionTemplate.parts,
      fields: question.questionTemplate.fields,
      autoSaveOn: question.questionTemplate.autoSaveOn,
      repeatable: question.questionTemplate.repeatable,
      buttonText: question.questionTemplate.buttonText,
      scaleType: question.questionTemplate.scaleType,
      scaleMin: question.questionTemplate.scaleMin,
      scaleMax: question.questionTemplate.scaleMax,
      scaleStep: question.questionTemplate.scaleStep,
      scaleFormat: question.questionTemplate.scaleFormat,
      scaleMaxLabel: question.questionTemplate.scaleMaxLabel,
      externalLink: question.questionTemplate.externalLink,
      otherPlaceholder: question.questionTemplate.otherPlaceholder,
      points: question.questionTemplate.points,
      answer: question.answer
        ? question.answer.answerText ||
          // A MULTIPART answer's uploaded files live nested inside
          // answerJson (e.g. an "Attached" upload part's
          // { upload: [{ url, name }], <partKey>: 'attached' }), not the
          // single-file fileUrl column resolved below - those raw urls
          // point at a private bucket (passport-docs) and 404 unsigned,
          // same bug this.resolveFileUrl already exists to prevent for
          // fileUrl. Walks the same way the Vault's Home Records list
          // already does (extractAnswerFileEntries) so a file that opens
          // fine there now also opens from the question itself (client
          // report, 2026-12-11: "unable to view files ... in property
          // records").
          (question.answer.answerJson
            ? rewriteAnswerFileUrls(question.answer.answerJson, (url) =>
                this.resolveFileUrl(url, userId),
              )
            : null) ||
          this.resolveFileUrl(question.answer.fileUrl, userId)
        : null,
      completed: question.status === 'COMPLETED',
      // Cross-question skip (client report, 2026-12-08): auto-completed
      // because its trigger question's answer made it not applicable (e.g.
      // "no heating system") — frontends skip over this in question
      // navigation rather than presenting it.
      skipped: question.skipped,
      dependsOn: question.questionTemplate.dependsOn ?? null,
      // Auto-fill provenance (tenure/property-type/EPC/council-tax
      // prefills) - locked is only ever true for the Ownership Profile
      // tenure question today; frontends should render a locked answer
      // read-only with a disclaimer built from prefillSource/
      // prefillSourceDate, plus (for the tenure question specifically) a
      // correction entry point via POST :questionId/tenure-correction/
      // preview and /confirm.
      prefillSource: question.answer?.prefillSource ?? null,
      prefillSourceDate: question.answer?.prefillSourceDate ?? null,
      locked: question.answer?.locked ?? false,
    }));

    return transformedQuestions;
  }

  async completeTask(taskId: string, userId: string) {
    const task = await this.prisma.passportSectionTask.findUnique({
      where: { id: taskId },
      include: {
        passportSection: {
          include: {
            passport: {
              select: { ownerId: true },
            },
          },
        },
        passportQuestions: {
          select: {
            id: true,
            status: true,
          },
        },
      },
    });

    if (!task) {
      throw new NotFoundException('Task not found');
    }

    // Check if user has access (owner or collaborator)
    const passportId = task.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(
      passportId,
      userId,
    );
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this task');
    }

    const totalQuestions = task.passportQuestions.length;
    const completedQuestions = task.passportQuestions.filter(
      (q) => q.status === 'COMPLETED',
    ).length;

    if (completedQuestions !== totalQuestions) {
      throw new BadRequestException('Task not finished');
    }

    await this.prisma.passportSectionTask.update({
      where: { id: taskId },
      data: { status: 'COMPLETED' },
    });

    // UMU Stamp Reward System V1 — re-checks every stamp this task's
    // completion could have just satisfied (this task alone, or as the
    // last piece of a multi-task/cross-section group). Fire-and-forget:
    // never allowed to block task completion.
    this.stampEvaluator
      .evaluatePassport(passportId, userId)
      .catch((err) => console.error(`[StampEvaluator] failed: ${err?.message}`));

    const sectionId = task.passportSection.id;

    const tasksInSection = await this.prisma.passportSectionTask.findMany({
      where: { passportSectionId: sectionId },
      select: { id: true, status: true },
    });

    const allTasksCompleted = tasksInSection.every(
      (t) => t.status === 'COMPLETED',
    );

    let sectionCompleted = false;
    let nextSectionId: string | undefined;
    let awardedBonusPoints = 0;
    let balanceAfterBonus: number | undefined;

    if (allTasksCompleted) {
      sectionCompleted = true;
      const currentSection = task.passportSection;
      const actionKey = sectionBonusActionKey(currentSection.key);

      // Guards against re-running the one-time completion side effects
      // (activity log, bonus award, next-section unlock) on every
      // subsequent completeTask call for this section — e.g. re-toggling
      // an already-answered NOTE question re-triggers this endpoint, and
      // without this check it would log a duplicate Timeline entry and
      // attempt to re-award the bonus (harmlessly blocked by the ledger's
      // idempotency guard, but reporting a false "0 pts" bonus back to a
      // celebration screen that's already been shown once).
      if (currentSection.status === 'COMPLETED') {
        const existingEntry = await this.prisma.pointsLedgerEntry.findUnique({
          where: { userId_actionKey_subjectId: { userId, actionKey, subjectId: sectionId } },
        });
        if (existingEntry) {
          awardedBonusPoints = existingEntry.amount;
          balanceAfterBonus = existingEntry.balanceAfter;
        }
        const nextSection = await this.prisma.passportSection.findFirst({
          where: { passportId: currentSection.passportId, order: { gt: currentSection.order } },
          orderBy: { order: 'asc' },
        });
        if (nextSection) nextSectionId = nextSection.id;
      } else {
        await this.prisma.passportSection.update({
          where: { id: sectionId },
          data: { status: 'COMPLETED' },
        });

        // Record an activity-ledger entry — surfaces on the Timeline tab. Not
        // "verified" - the owner answered every question, nobody has
        // professionally checked it (UMU_278 handoff, 2 Oct 2026).
        await this.passportService.logActivity(currentSection.passportId, {
          type: 'SECTION_COMPLETED',
          title: `${currentSection.title} completed`,
          actor: 'You',
          icon: '📎',
          metadata: { sectionKey: currentSection.key },
        });
        // Section-completion bonus, on top of whatever per-question points
        // were already earned along the way. Amount varies by section (see
        // section-bonuses.ts) — subjectId = sectionId, so this can only
        // ever fire once per section. Awaited (unlike CORE_PASSPORT_COMPLETE
        // below) because the section-complete celebration screen needs the
        // exact bonus amount + resulting balance to show "425 -> 455 pts" —
        // still wrapped in try/catch so a rewards hiccup never fails task
        // completion itself.
        try {
          const awarded = await this.rewards.award(userId, actionKey, sectionId, {
            passportId: currentSection.passportId,
          });
          if (awarded) {
            awardedBonusPoints = awarded.amount;
            balanceAfterBonus = awarded.balanceAfter;
          }
        } catch (err: any) {
          console.error(`[Rewards] ${actionKey} award failed: ${err?.message}`);
        }
        const nextSection = await this.prisma.passportSection.findFirst({
          where: {
            passportId: currentSection.passportId,
            order: {
              gt: currentSection.order,
            },
          },
          orderBy: { order: 'asc' },
        });

        if (nextSection) {
          await this.prisma.passportSection.update({
            where: { id: nextSection.id },
            data: { status: 'ACTIVE' },
          });
          nextSectionId = nextSection.id;
        } else {
          // No next section left to activate — check whether every section
          // on this passport is now COMPLETED (re-query rather than assume
          // order-based "last section" means "all done", since sections can
          // in principle be skipped/reordered). "Complete core Property
          // Passport" — 1000 pts per the client's Major Actions Points
          // Framework. subjectId = passportId, so this can only ever fire
          // once per passport. Never allowed to block task completion.
          const allSections = await this.prisma.passportSection.findMany({
            where: { passportId: currentSection.passportId },
            select: { status: true },
          });
          if (allSections.length > 0 && allSections.every((s) => s.status === 'COMPLETED')) {
            this.rewards
              .award(userId, 'CORE_PASSPORT_COMPLETE', currentSection.passportId, {
                passportId: currentSection.passportId,
              })
              .catch((err) =>
                console.error(`[Rewards] CORE_PASSPORT_COMPLETE award failed: ${err?.message}`),
              );
          }
        }
      }
    }

    return {
      success: true,
      sectionCompleted,
      nextSectionId,
      sectionBonusPoints: awardedBonusPoints,
      balanceAfterBonus,
    };
  }
}
