import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
} from '@nestjs/common';
import { randomBytes, randomInt } from 'crypto';
import { Prisma } from '@prisma/client';
import { Resend } from 'resend';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3002';
import { PrismaService } from '../prisma/prisma.service';
import { AnswerQuestionDto } from './dto/answer-question.dto';
import { PassportService } from '../passport/passport.service';
import { PassportEventsService } from '../passport/passport-events.service';
import { PassportActionsService } from '../passport/passport-actions.service';
import { PathwayService } from '../passport/pathway.service';
import { PassportEventType } from '../passport/passport-event-types';
import { RewardsService } from '../rewards/rewards.service';
import { DocumentsService } from '../documents/documents.service';
import { publicUrlFor, storedFilename, isRemoteMode, uploadsPathFrom, PUBLIC_BUCKETS } from '../common/storage';
import { resolveFrontendBaseUrl } from '../common/frontend-url';
import { FilesService } from '../files/files.service';

@Injectable()
export class QuestionService {
  // Finding #6 (Onward pen-test, 2026-11-16): was 30 days ("signing can
  // take a while"). Shortened considerably - the OTP-at-sign-time gate
  // below is the real fix, this just caps how long a forwarded/stale link
  // keeps working at all. Revisit once the solicitor-reviewed approach is
  // confirmed; this is a reasonable interim default, not a final answer.
  private static readonly SIGN_LINK_EXPIRY_DAYS = 7;
  private static readonly SIGN_OTP_EXPIRY_MINUTES = 10;
  private static readonly SIGN_OTP_MAX_ATTEMPTS = 5;
  private static readonly SIGN_OTP_RESEND_COOLDOWN_SECONDS = 60;
  private readonly resend = new Resend(process.env.RESEND_API_KEY ?? '');
  private readonly signOtpFrom =
    process.env.RESEND_FROM ?? 'UMovingU <onboarding@resend.dev>';

  constructor(
    private prisma: PrismaService,
    private passportService: PassportService,
    private events: PassportEventsService,
    private actions: PassportActionsService,
    private pathways: PathwayService,
    private rewardsService: RewardsService,
    private documentsService: DocumentsService,
    private files: FilesService,
  ) {}

  // Same signing this app always needs on a private-bucket (passport-docs)
  // fileUrl before handing it to a client - see task.service.ts's
  // identically-named helper for the fuller history. uploadQuestionFile and
  // uploadPartFile returned the bare, unsigned url straight from storage,
  // so tapping "View" immediately after upload 404'd even though the exact
  // same file opened fine once the page reloaded and fetched it through
  // getTaskQuestions (client report, 2026-12-11).
  private resolveFileUrl(url: string | null | undefined, viewerUserId: string): string | null | undefined {
    if (!url) return url;
    const uploadsPath = uploadsPathFrom(url);
    if (!uploadsPath) return url;
    const bucket = uploadsPath.match(/^\/uploads\/([^/]+)\//)?.[1];
    if (!bucket || PUBLIC_BUCKETS.has(bucket)) return url;
    const relPath = uploadsPath.replace(/^\/uploads\//, '');
    return `${BASE_URL}${this.files.buildSignedUrl(relPath, viewerUserId)}`;
  }

  // `kind` lets one question host more than one independently-tracked
  // document list — Deposit Protection needs this: the protection
  // certificate and the served prescribed-information copy are legally
  // distinct documents (client feedback item #7), but both live under the
  // same deposit_upload question. Defaults to the plain form so existing
  // Gas Safety/EPC/EICR/Insurance tags (landlord-cert:<questionId>, no
  // kind) keep matching unchanged.
  private copyTag(questionId: string, kind?: string): string {
    return kind ? `landlord-cert:${kind}:${questionId}` : `landlord-cert:${questionId}`;
  }

  private async assertQuestionAccess(questionId: string, userId: string) {
    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      include: { passportSectionTask: { include: { passportSection: true } } },
    });
    if (!question) throw new NotFoundException('Question not found');
    const passportId = question.passportSectionTask.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(passportId, userId);
    if (!hasAccess) throw new ForbiddenException('You do not have access to this question');
    return question;
  }

  // Multi-copy certificate retention (client feedback items 1a/3) — a
  // landlord uploading a renewed Gas Safety cert or EPC shouldn't lose
  // the previous copy, which they may still need for compliance history.
  // Reuses UserDocument (the same model/storage/signed-URL machinery as
  // the general /documents vault) rather than the single QuestionAnswer
  // .fileUrl slot every other UPLOAD question still uses, tagged per
  // question so it stays scoped to just this section's list.
  async listQuestionCopies(questionId: string, userId: string, kind?: string) {
    await this.assertQuestionAccess(questionId, userId);
    return this.documentsService.getDocumentsByTag(userId, this.copyTag(questionId, kind));
  }

  async uploadQuestionCopy(questionId: string, userId: string, file: any, name?: string, kind?: string) {
    const question = await this.assertQuestionAccess(questionId, userId);
    const doc = await this.documentsService.uploadDocument(
      userId,
      file,
      name || '',
      [this.copyTag(questionId, kind)],
    );
    // Multi-copy uploads never touch QuestionAnswer (they live on
    // UserDocument instead — see listQuestionCopies), so without this the
    // question stays PENDING forever even with real certificates on file:
    // section-completion, the passport progress %, and the compliance
    // card's status pill all read PassportQuestion.status, not the copies
    // list. Mark it COMPLETED the same way answerQuestion() does on the
    // first successful copy.
    if (question.status !== 'COMPLETED') {
      await this.prisma.passportQuestion.update({
        where: { id: questionId },
        data: { status: 'COMPLETED' },
      });
    }
    return doc;
  }

  async deleteQuestionCopy(userId: string, docId: string) {
    // Ownership check fires here, before any of the document's own metadata
    // (tags) is read — deleteDocument() below re-checks this properly with
    // a full row fetch and is what actually enforces it (nothing was ever
    // returned to a non-owning caller, so this was a code-quality ordering
    // nit, not a live leak), but reading a byte of someone else's document
    // before confirming ownership is still the wrong order to write
    // (security review 2026-09-22, L10).
    const owned = await this.prisma.userDocument.findUnique({
      where: { id: docId },
      select: { userId: true, tags: true },
    });
    if (owned && owned.userId !== userId) {
      throw new ForbiddenException();
    }
    // Read the tag before deleting so we know which question to re-check
    // afterwards — removing a landlord's only certificate shouldn't leave
    // the section showing complete with nothing on file.
    const tag = (owned?.tags as string[] | null)?.find((t) => t.startsWith('landlord-cert:'));
    // Tag shape is either landlord-cert:<questionId> or, for a
    // multi-kind question (Deposit Protection's cert vs served-PI),
    // landlord-cert:<kind>:<questionId> — the id is always the LAST
    // segment either way.
    const questionId = tag?.split(':').pop();

    const result = await this.documentsService.deleteDocument(userId, docId);

    if (questionId) {
      const [remaining, question] = await Promise.all([
        this.documentsService.getDocumentsByTag(userId, tag!),
        this.prisma.passportQuestion.findUnique({
          where: { id: questionId },
          include: { answer: true },
        }),
      ]);
      const hasLegacyFile = !!question?.answer?.fileUrl;
      if (remaining.length === 0 && !hasLegacyFile && question?.status === 'COMPLETED') {
        await this.prisma.passportQuestion.update({
          where: { id: questionId },
          data: { status: 'PENDING' },
        });
      }
    }

    return result;
  }

  async answerQuestion(
    questionId: string,
    userId: string,
    dto: AnswerQuestionDto,
  ) {
    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      include: {
        questionTemplate: { select: { points: true, title: true, order: true } },
        passportSectionTask: {
          include: {
            passportSection: {
              select: { key: true, passportId: true },
            },
          },
        },
      },
    });

    if (!question) {
      throw new NotFoundException('Question not found');
    }

    // Check if user has access (owner or collaborator)
    const passportId = question.passportSectionTask.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(
      passportId,
      userId,
    );
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this question');
    }

    let answerText: string | null = null;
    let answerJson: any = null;
    let fileUrl: string | null = null;

    if (typeof dto.value === "string") {
      if (
        dto.value.startsWith("http://") ||
        dto.value.startsWith("https://") ||
        dto.value.startsWith("s3://")
      ) {
        fileUrl = dto.value;
      } else {
        answerText = dto.value;
      }
    } else if (typeof dto.value === "object" && dto.value !== null) {
      answerJson = dto.value;
    } else {
      answerText = String(dto.value);
    }

    // Captured before the upsert overwrites it, so the History event can
    // record what changed (client History spec: "preserve the previous and
    // new response"). QuestionAnswer has no version history of its own —
    // this is the only place the prior value is ever visible again.
    const previousAnswer = await this.prisma.questionAnswer.findUnique({
      where: { passportQuestionId: questionId },
      select: { answerText: true, answerJson: true, fileUrl: true, lastEditedByUserId: true, locked: true },
    });

    // Locked prefills (currently just the Ownership Profile tenure
    // question) can't be overwritten through the generic save path - a
    // correction here has to go through tenure-correction/preview+confirm
    // below, since it can add/remove the whole Leasehold section and the
    // seller needs to see that before it happens, not have it silently
    // slip in through a normal answer save.
    if (previousAnswer?.locked) {
      throw new BadRequestException(
        'This answer is locked - use POST /questions/:questionId/tenure-correction/preview and /confirm to change it.',
      );
    }

    // Collaborator permission levels (Add Collaborator feature, client
    // handoff, 2 Oct 2026) - the owner always passes; see
    // PassportService.checkWriteAccess for what each level actually means.
    const writeAccess = await this.passportService.checkWriteAccess(
      passportId,
      userId,
      previousAnswer ? { lastEditedByUserId: previousAnswer.lastEditedByUserId } : null,
    );
    if (!writeAccess.allowed) {
      throw new ForbiddenException(
        previousAnswer
          ? 'Your collaborator access does not allow changing an answer someone else added'
          : 'Your collaborator access is view-only',
      );
    }

    await this.prisma.questionAnswer.upsert({
      where: { passportQuestionId: questionId },
      update: {
        answerText,
        answerJson,
        fileUrl,
        lastEditedByUserId: userId,
      },
      create: {
        passportQuestionId: questionId,
        answerText,
        answerJson,
        fileUrl,
        lastEditedByUserId: userId,
      },
    });

    const isCleared = answerText == null && answerJson == null && fileUrl == null;
    // Re-saving the exact same value (a duplicate submit, a form re-render
    // that fires an unchanged autosave, etc.) must not create a second
    // History entry — client spec build check #2: "Re-saving unchanged data
    // does not create duplicate history." Compare by value, not just
    // presence, before deciding whether anything actually changed.
    const valueUnchanged =
      !!previousAnswer &&
      previousAnswer.answerText === answerText &&
      JSON.stringify(previousAnswer.answerJson ?? null) === JSON.stringify(answerJson ?? null) &&
      previousAnswer.fileUrl === fileUrl;

    if (!valueUnchanged) {
      await this.events.logEvent({
        passportId,
        eventType: isCleared
          ? PassportEventType.QUESTION_ANSWER_CLEARED
          : previousAnswer
            ? PassportEventType.QUESTION_ANSWER_CHANGED
            : PassportEventType.QUESTION_ANSWER_ADDED,
        actorType: 'OWNER',
        actorId: userId,
        entityType: 'QUESTION_ANSWER',
        entityId: questionId,
        sectionId: question.passportSectionTask.passportSection.key,
        sourceType: 'OWNER_INPUT',
        // A collaborator granted historyAccess still can't see an
        // OWNER_ONLY event (PassportEventsService.authorizeHistoryRead
        // only grants them COLLABORATOR/BUYER/PUBLIC) - this was leaving
        // History empty for every collaborator regardless of their access
        // level, since answers/uploads are almost everything it logs
        // (client report, 2026-12-04).
        visibilityClass: 'COLLABORATOR',
        beforeRef: previousAnswer
          ? { answerText: previousAnswer.answerText, answerJson: previousAnswer.answerJson, fileUrl: previousAnswer.fileUrl }
          : null,
        afterRef: { answerText, answerJson, fileUrl },
        correlationId: questionId,
      });
    }

    // Rule engine: evaluate after the answer is saved and its event logged,
    // per the spec's sequence (save → evaluate using current answers →
    // create/supersede action → return). Never let a rule-evaluation
    // failure block the answer save that already succeeded.
    this.actions
      .evaluateRulesForQuestion(passportId, question.questionTemplateId, userId)
      .catch((err) => console.error('[Rules] evaluation failed:', err?.message ?? err));

    // Resolution pathways: open a guided pathway when this answer matches a
    // known trigger (client handoff, 2026-09-29). Silently no-ops for the
    // ~80% of questions not yet mapped to source content — see
    // src/scripts/archive/import-passport-content.ts. Must be awaited, not
    // fire-and-forget: the frontend calls GET :questionId/guidance in a
    // separate request immediately after this one returns, expecting to see
    // whatever journey this answer just opened - firing this in the
    // background raced that follow-up request (it includes a first-time,
    // non-cached external postcode lookup for the property's nation, which
    // is slow enough to lose the race reliably), silently dropping the
    // pathway/follow-up questions a homeowner had just been shown (client
    // report, 2026-12-05: "boundary follow-up questions disappeared").
    try {
      await this.pathways.checkTriggersForAnswer(
        passportId,
        question.questionTemplateId,
        answerJson ?? answerText,
        userId,
      );
    } catch (err) {
      console.error('[Pathways] trigger check failed:', err?.message ?? err);
    }

    const wasAlreadyCompleted = question.status === 'COMPLETED';

    await this.prisma.passportQuestion.update({
      where: { id: questionId },
      data: { status: "COMPLETED", skipped: false },
    });

    // Cross-question skip (client report, 2026-12-08): auto-complete or
    // revive sibling questions in this task whose QuestionTemplate.dependsOn
    // points at this one — e.g. "no heating system" skips the later
    // type/install-date/service-history questions. Must be awaited so its
    // return value (which siblings changed) is ready before this method
    // returns — the frontend never re-fetches the task's question list on
    // its own after a save, it only patches the single answered question
    // into its already-loaded, in-memory list (usePassportRuntime.ts's
    // saveAnswer/applyQuestionVisibility), so any sibling skip/un-skip has
    // to be handed back in this response or the frontend never learns about
    // it and still shows a question the backend already marked not
    // applicable (client report, 2026-12-10 - the backend-side half of this
    // was fixed by awaiting this call, but that alone wasn't enough). A
    // failure here still shouldn't fail the answer save that already
    // succeeded, so it's wrapped rather than left to propagate.
    let updatedSiblings: Array<{ id: string; skipped: boolean; status: string }> = [];
    try {
      updatedSiblings = await this.evaluateDependentQuestions(
        question.passportSectionTaskId,
        question.questionTemplate.order,
        answerJson ?? answerText,
      );
    } catch (err) {
      console.error('[DependsOn] evaluation failed:', err?.message ?? err);
    }

    // Counts today toward the daily-activity streak regardless of whether
    // this question was already answered before — any real interaction on
    // the passport should keep a streak alive, not just first-time
    // completions. Fire-and-forget: never let this affect the save.
    this.rewardsService.recordDailyActivity(userId).catch(() => {});

    // Award points the first time this question is ever completed. Never
    // let a rewards hiccup fail the answer save — the DB unique constraint
    // on passportQuestionId is the real idempotency guarantee regardless
    // of this pre-check, so this is belt-and-suspenders, not load-bearing.
    let pointsAwarded = 0;
    if (!wasAlreadyCompleted) {
      try {
        // MULTIPART questions are seeded with an intentionally blank
        // QuestionTemplate.title (their label is built from `parts` on the
        // frontend instead) — ~60% of templates are this type. Falling
        // back to the task's title keeps the ledger description readable
        // instead of rendering as `Answered: ""`.
        const questionLabel =
          question.questionTemplate.title?.trim() || question.passportSectionTask.title;
        const awarded = await this.rewardsService.awardForQuestion(
          userId,
          questionId,
          question.questionTemplate.points,
          `Answered: "${questionLabel}"`,
          {
            passportId: question.passportSectionTask.passportSection.passportId,
            sectionKey: question.passportSectionTask.passportSection.key,
          },
        );
        if (awarded) pointsAwarded = awarded.amount;
      } catch {
        /* non-critical — the answer itself already saved successfully */
      }
    }

    return { success: true, pointsAwarded, updatedSiblings };
  }

  // Re-evaluates every sibling question in the same task whose
  // QuestionTemplate.dependsOn references `triggerOrder` (the QuestionTemplate
  // order of the question that was just answered). A sibling whose own
  // answer isn't required by the trigger value is auto-marked COMPLETED +
  // skipped so task completion isn't blocked on a question that no longer
  // applies; one that was previously skipped but is now required is
  // reverted to PENDING so the user is actually asked. A sibling the user
  // has genuinely answered (skipped === false, status COMPLETED) is never
  // touched here.
  // Normalizes a saved answer (RADIO string, CHECKBOX array, or CHECKBOX
  // {values, otherText} object) down to the list of selected option values
  // so dependsOn.showOnValues can be checked the same way regardless of
  // the trigger question's type.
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

  private async evaluateDependentQuestions(
    passportSectionTaskId: string,
    triggerOrder: number,
    triggerAnswer: any,
  ): Promise<Array<{ id: string; skipped: boolean; status: string }>> {
    const triggerValues = this.normalizeAnswerValues(triggerAnswer);
    const updatedSiblings: Array<{
      id: string;
      skipped: boolean;
      status: string;
    }> = [];

    const siblings = await this.prisma.passportQuestion.findMany({
      where: { passportSectionTaskId },
      select: {
        id: true,
        status: true,
        skipped: true,
        questionTemplate: { select: { dependsOn: true } },
      },
    });

    for (const sibling of siblings) {
      const dependsOn = sibling.questionTemplate.dependsOn as
        | { order?: number; showOnValues?: string[] }
        | null;
      if (!dependsOn || dependsOn.order !== triggerOrder) continue;

      const satisfied =
        Array.isArray(dependsOn.showOnValues) &&
        triggerValues.some((v) => dependsOn.showOnValues!.includes(v));

      if (!satisfied && !sibling.skipped) {
        await this.prisma.passportQuestion.update({
          where: { id: sibling.id },
          data: { status: 'COMPLETED', skipped: true },
        });
        updatedSiblings.push({
          id: sibling.id,
          skipped: true,
          status: 'COMPLETED',
        });
      } else if (satisfied && sibling.skipped) {
        await this.prisma.passportQuestion.update({
          where: { id: sibling.id },
          data: { status: 'PENDING', skipped: false },
        });
        updatedSiblings.push({
          id: sibling.id,
          skipped: false,
          status: 'PENDING',
        });
      }
    }

    return updatedSiblings;
  }

  /**
   * Shared validation for both tenure-correction steps below: confirms
   * this question really is the Ownership Profile tenure CHIPS question
   * (sectionKey/taskKey/order 4, same addressing used to seed its prefill
   * in passport.service.ts) and that the new value is one of the 6 real
   * options, and returns what the caller needs.
   */
  private async loadTenureCorrectionContext(questionId: string, userId: string, value: string) {
    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      include: {
        questionTemplate: { select: { sectionKey: true, taskKey: true, order: true } },
        passportSectionTask: {
          select: { passportSection: { select: { passportId: true } } },
        },
      },
    });
    if (!question) throw new NotFoundException('Question not found');

    const t = question.questionTemplate;
    if (t.sectionKey !== 'ownershipProfile' || t.taskKey !== 'give_your_home_a_story' || t.order !== 4) {
      throw new BadRequestException('This is not the tenure question.');
    }

    const passportId = question.passportSectionTask.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(passportId, userId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this question');
    }

    const chipsValue = PassportService.TENURE_TO_CHIPS_VALUE[value];
    if (!chipsValue) {
      throw new BadRequestException(
        `tenure must be one of: ${Object.keys(PassportService.TENURE_TO_CHIPS_VALUE).join(', ')}`,
      );
    }

    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { propertyId: true },
    });

    return { question, passportId, propertyId: passport?.propertyId ?? null, chipsValue };
  }

  /** Read-only: shows what correcting tenure would do before it happens. */
  async previewTenureCorrection(questionId: string, userId: string, value: string) {
    const { passportId } = await this.loadTenureCorrectionContext(questionId, userId, value);
    return this.passportService.previewTenureChange(passportId, value);
  }

  /** Applies the correction: updates Property.tenure, re-locks the answer
   * with the new value, adds/hides the Leasehold section as needed, and
   * re-evaluates the 4 Ownership Profile follow-ups via the same
   * dependsOn engine every other skip/revive already goes through. */
  async confirmTenureCorrection(questionId: string, userId: string, value: string) {
    const { question, passportId, propertyId, chipsValue } =
      await this.loadTenureCorrectionContext(questionId, userId, value);

    if (propertyId) {
      await this.prisma.property.update({
        where: { id: propertyId },
        data: { tenure: value, tenureSource: 'OWNER_CORRECTED', tenureResolvedAt: new Date() },
      });
    }

    await this.prisma.questionAnswer.upsert({
      where: { passportQuestionId: questionId },
      update: {
        answerText: chipsValue,
        answerJson: Prisma.JsonNull,
        lastEditedByUserId: userId,
        prefillSource: 'OWNER_CORRECTED',
        prefillSourceDate: new Date(),
        locked: true,
      },
      create: {
        passportQuestionId: questionId,
        answerText: chipsValue,
        lastEditedByUserId: userId,
        prefillSource: 'OWNER_CORRECTED',
        prefillSourceDate: new Date(),
        locked: true,
      },
    });

    const sectionResult = await this.passportService.applyTenureSectionReconciliation(
      passportId,
      value,
    );

    let updatedSiblings: Array<{ id: string; skipped: boolean; status: string }> = [];
    try {
      updatedSiblings = await this.evaluateDependentQuestions(
        question.passportSectionTaskId,
        question.questionTemplate.order,
        chipsValue,
      );
    } catch (err) {
      console.error('[DependsOn] evaluation failed:', err?.message ?? err);
    }

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.QUESTION_ANSWER_CHANGED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'QUESTION_ANSWER',
      entityId: questionId,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'COLLABORATOR',
      afterRef: { answerText: chipsValue, tenureCorrection: true, ...sectionResult },
      correlationId: questionId,
    });

    return { success: true, ...sectionResult, updatedSiblings };
  }

  async uploadQuestionFile(questionId: string, userId: string, file: any) {
    if (!file) throw new BadRequestException('No file provided');

    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      include: {
        passportSectionTask: {
          include: { passportSection: { include: { passport: { select: { ownerId: true } } } } },
        },
      },
    });
    if (!question) throw new NotFoundException('Question not found');

    const passportId = question.passportSectionTask.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(passportId, userId);
    if (!hasAccess) throw new ForbiddenException('You do not have access to this question');

    // passport-docs is a PRIVATE bucket — publicUrlFor returns the
    // relative `/uploads/passport-docs/<filename>` form in both modes,
    // and FilesService later wraps it in a signed /files/... URL on
    // read. We prepend BASE_URL only in disk mode to preserve legacy
    // behaviour; S3 mode stores the relative form so the existing
    // ownership lookup in FilesService.userOwnsFilePath matches.
    const relative = publicUrlFor('passport-docs', storedFilename(file));
    const fileUrl = isRemoteMode ? relative : `${BASE_URL}${relative}`;

    const previousAnswer = await this.prisma.questionAnswer.findUnique({
      where: { passportQuestionId: questionId },
      select: { fileUrl: true, answerJson: true },
    });

    // Persist the upload as the question's answer + carry the original
    // filename in answerJson so the UI can show "Gas Safety 2026.pdf"
    // instead of the random server-side filename.
    await this.prisma.questionAnswer.upsert({
      where: { passportQuestionId: questionId },
      update: {
        fileUrl,
        answerJson: {
          fileName: file.originalname,
          mimeType: file.mimetype,
          size: file.size,
        } as any,
      },
      create: {
        passportQuestionId: questionId,
        fileUrl,
        answerJson: {
          fileName: file.originalname,
          mimeType: file.mimetype,
          size: file.size,
        } as any,
      },
    });

    await this.prisma.passportQuestion.update({
      where: { id: questionId },
      data: { status: 'COMPLETED' },
    });

    await this.events.logEvent({
      passportId,
      eventType: previousAnswer?.fileUrl
        ? PassportEventType.DOCUMENT_REPLACED
        : PassportEventType.DOCUMENT_UPLOADED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'QUESTION_ANSWER',
      entityId: questionId,
      sectionId: question.passportSectionTask.passportSection.key,
      sourceType: 'OWNER_INPUT',
      // See the matching comment on the answerQuestion() event above -
      // same OWNER_ONLY-hides-it-from-every-collaborator bug.
      visibilityClass: 'COLLABORATOR',
      beforeRef: previousAnswer?.fileUrl ? { fileUrl: previousAnswer.fileUrl, ...(previousAnswer.answerJson as object ?? {}) } : null,
      afterRef: { fileUrl, fileName: file.originalname, mimeType: file.mimetype, size: file.size },
      correlationId: questionId,
    });

    return { url: this.resolveFileUrl(fileUrl, userId), name: file.originalname, mimeType: file.mimetype, size: file.size };
  }

  // For a file uploaded as ONE PART of a MULTIPART question — e.g. the
  // "photos" part of services/electricity, which sits alongside a
  // separate property_rewired yes/no part in the SAME PassportQuestion.
  // uploadQuestionFile() above upserts the whole QuestionAnswer row
  // (wiping every other part's answer already in answerJson) and force-
  // completes the question — correct for a real standalone upload
  // question, destructive here. This only verifies access, stores the
  // file, and returns its URL; the caller merges that URL into the
  // part's own answer and saves the WHOLE multipart answer normally
  // (MultipartQuestion.vue's updatePartAnswer -> the regular save flow).
  async uploadPartFile(questionId: string, userId: string, file: any) {
    if (!file) throw new BadRequestException('No file provided');

    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      include: {
        passportSectionTask: {
          include: { passportSection: { include: { passport: { select: { ownerId: true } } } } },
        },
      },
    });
    if (!question) throw new NotFoundException('Question not found');

    const passportId = question.passportSectionTask.passportSection.passportId;
    const hasAccess = await this.passportService.checkUserAccess(passportId, userId);
    if (!hasAccess) throw new ForbiddenException('You do not have access to this question');

    const relative = publicUrlFor('passport-docs', storedFilename(file));
    const fileUrl = isRemoteMode ? relative : `${BASE_URL}${relative}`;

    return { url: this.resolveFileUrl(fileUrl, userId), name: file.originalname, mimeType: file.mimetype, size: file.size };
  }

  // ── Tenancy Agreement e-signature (client feedback: "Send to tenant
  // to e-sign", held earlier this session pending scope, now approved —
  // magic link, drawn signature). The tenant has no umovingu account, so
  // access is by long-lived signed token (TenancySignLink) rather than
  // JWT — same reasoning as SharedPassportLink, but write-capable and
  // longer-lived (signing can take days, not a 3-hour viewing window).
  // Signature images are stored as data: URLs directly in the answer's
  // JSON blob rather than going through the file-upload pipeline — the
  // tenant is unauthenticated, so the ownership/signed-URL machinery
  // every other upload uses doesn't apply, and a signature PNG is small
  // enough that a Postgres text column is the simpler, safer choice.
  private frontendBaseUrl(requestOrigin?: string | null): string {
    return resolveFrontendBaseUrl(requestOrigin);
  }

  // Tenancy Agreement re-issues and Inventory check-outs now save
  // `{ records: [...] }` and append rather than overwrite, so the
  // sign-link flow (which used to read/write the answer's JSON directly
  // as one flat record) needs to target the LAST record in that array.
  // Falls back to treating the whole blob as one flat record for
  // passports saved before this change.
  private latestSignableRecord(answerJson: any): any {
    const raw = answerJson ?? {};
    if (Array.isArray(raw.records)) return raw.records[raw.records.length - 1] ?? {};
    return raw;
  }

  private withUpdatedLatestRecord(answerJson: any, mutate: (record: any) => void): any {
    const raw = answerJson ?? {};
    if (Array.isArray(raw.records) && raw.records.length) {
      const records = [...raw.records];
      const last = { ...records[records.length - 1] };
      mutate(last);
      records[records.length - 1] = last;
      return { ...raw, records };
    }
    const flat = { ...raw };
    mutate(flat);
    return flat;
  }

  async createTenancySignLink(
    questionId: string,
    userId: string,
    kind: 'tenancy' | 'inventory' = 'tenancy',
    requestOrigin?: string | null,
    tenantEmail?: string,
  ) {
    await this.assertQuestionAccess(questionId, userId);
    const email = tenantEmail?.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new BadRequestException('A valid tenant email is required to create a signing link.');
    }
    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(
      Date.now() + QuestionService.SIGN_LINK_EXPIRY_DAYS * 24 * 60 * 60 * 1000,
    );
    const link = await this.prisma.tenancySignLink.create({
      data: { passportQuestionId: questionId, token, kind, expiresAt, tenantEmail: email },
    });
    return { token: link.token, url: `${this.frontendBaseUrl(requestOrigin)}/sign/${kind}/${link.token}` };
  }

  private async sendSignOtpEmail(email: string, otp: string): Promise<void> {
    const result = await this.resend.emails.send({
      from: this.signOtpFrom,
      to: email,
      subject: `Your UMovingU signing code: ${otp}`,
      html: `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:480px;margin:0 auto;padding:32px 24px;background:#ffffff;">
  <div style="text-align:center;margin-bottom:32px;">
    <h2 style="color:#1f2024;font-size:22px;margin:16px 0 4px;">Confirm it's you</h2>
    <p style="color:#8f9094;font-size:14px;margin:0;">Enter this code to sign your document</p>
  </div>
  <div style="background:#f6f6f7;border-radius:16px;padding:28px;text-align:center;margin-bottom:24px;">
    <p style="color:#8f9094;font-size:12px;letter-spacing:1px;text-transform:uppercase;margin:0 0 12px;">Your signing code</p>
    <div style="font-size:40px;font-weight:700;letter-spacing:10px;color:#00a19a;">${otp}</div>
    <p style="color:#8f9094;font-size:12px;margin:12px 0 0;">Expires in ${QuestionService.SIGN_OTP_EXPIRY_MINUTES} minutes</p>
  </div>
  <p style="color:#8f9094;font-size:13px;text-align:center;margin:0;">If you weren't expecting to sign a document, you can safely ignore this email.</p>
  <hr style="border:none;border-top:1px solid #e5e5ea;margin:24px 0;" />
  <p style="color:#b4b5b8;font-size:11px;text-align:center;margin:0;">&#169; ${new Date().getFullYear()} UMovingU. All rights reserved.</p>
</div>`,
    });
    if (result.error) {
      throw new Error(`Resend rejected the send: ${JSON.stringify(result.error)}`);
    }
  }

  // Unauthenticated (token is the credential) - sends/resends the one-time
  // code the tenant must supply, in the same request, when they actually
  // submit their signature (see submitTenantSignature). Deliberately NOT a
  // persisted "verified" flag - that would let a forwarded link stay
  // signable forever after the real tenant verifies once (finding #6).
  async requestSignOtp(token: string) {
    const link = await this.prisma.tenancySignLink.findUnique({ where: { token } });
    if (!link) throw new NotFoundException('This signing link is invalid.');
    if (link.expiresAt < new Date()) throw new ForbiddenException('This signing link has expired.');
    if (link.usedAt) throw new ForbiddenException('This document has already been signed.');

    if (
      link.otpSentAt &&
      link.otpSentAt.getTime() >
        Date.now() - QuestionService.SIGN_OTP_RESEND_COOLDOWN_SECONDS * 1000
    ) {
      throw new BadRequestException(
        'A code was already sent - check your email, or wait a moment before requesting another.',
      );
    }

    const otp = randomInt(100000, 1000000).toString();
    const now = new Date();
    await this.prisma.tenancySignLink.update({
      where: { token },
      data: {
        otpCode: otp,
        otpSentAt: now,
        otpExpiresAt: new Date(now.getTime() + QuestionService.SIGN_OTP_EXPIRY_MINUTES * 60 * 1000),
        otpAttempts: 0,
      },
    });

    try {
      await this.sendSignOtpEmail(link.tenantEmail, otp);
    } catch (mailErr) {
      console.error('[Sign OTP] Failed to send email:', mailErr?.message ?? mailErr);
      if (process.env.NODE_ENV !== 'production') {
        console.log(`[Sign OTP DEV] Code for ${link.tenantEmail}: ${otp}`);
      }
      throw new BadRequestException('Could not send the signing code - please try again.');
    }

    return { sent: true };
  }

  async getTenancySignData(token: string) {
    const link = await this.prisma.tenancySignLink.findUnique({ where: { token } });
    if (!link) throw new NotFoundException('This signing link is invalid.');
    if (link.expiresAt < new Date()) throw new ForbiddenException('This signing link has expired.');

    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: link.passportQuestionId },
      include: {
        answer: true,
        passportSectionTask: {
          include: {
            passportSection: {
              include: {
                passport: true,
                tasks: {
                  include: {
                    passportQuestions: { include: { questionTemplate: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    if (!question) throw new NotFoundException('Document not found.');

    const record = this.latestSignableRecord(question.answer?.answerJson);
    const section = question.passportSectionTask.passportSection;
    const propertyAddress = section.passport.addressLine1 ?? '';
    const landlordSigned = !!record.audit?.landlord;
    const tenantSigned = !!record.audit?.tenant;

    if (link.kind === 'inventory') {
      // Evidence photos live on the sibling UPLOAD question in the same
      // section (see MULTI_COPY_SECTIONS/drawerUploadQuestion on the
      // frontend), tagged landlord-cert:<uploadQuestionId> — not on this
      // DATE question itself. The tenant has no account/JWT to call the
      // authed /questions/:id/copies route, so read the tag directly here
      // using the passport owner's userId (the sign token already proves
      // the sharing intent).
      const uploadQuestion = (section.tasks ?? [])
        .flatMap((t: any) => t.passportQuestions ?? [])
        .find((q: any) => q.questionTemplate?.type === 'UPLOAD');
      const photos = uploadQuestion
        ? await this.documentsService.getDocumentsByTag(
            section.passport.ownerId,
            this.copyTag(uploadQuestion.id),
          )
        : [];
      // Per-room photos (client feedback: a photo added while working
      // through a room should show up wherever the record is reviewed,
      // grouped under that room) — same room-<roomId> kind tag the
      // landlord's room-capture screen uploads under.
      const roomsRaw = record.rooms ?? [];
      const roomPhotoEntries = uploadQuestion
        ? await Promise.all(
            roomsRaw.map(async (r: any) => {
              const docs = await this.documentsService.getDocumentsByTag(
                section.passport.ownerId,
                this.copyTag(uploadQuestion.id, `room-${r.id}`),
              );
              return [r.id, docs.map((p) => ({ name: p.name, fileUrl: p.fileUrl }))] as const;
            }),
          )
        : [];
      const photosByRoom = Object.fromEntries(roomPhotoEntries);

      // Inventory has no assembled document text (Tenancy Agreement's
      // docText) — summarise the room-by-room record instead, matching
      // what the landlord already sees on the review screen.
      return {
        kind: 'inventory',
        tenantName: record.tenantName ?? '',
        propertyAddress,
        inventoryType: record.type ?? 'checkin',
        furnishing: record.furnishing ?? '',
        completedAt: record.completedAt ?? '',
        photos: photos.map((p) => ({ name: p.name, fileUrl: p.fileUrl })),
        rooms: roomsRaw.map((r: any) => ({
          name: r.name,
          items: (r.items ?? []).map((i: any) => ({ name: i.name, condition: i.condition, cleanliness: i.cleanliness, note: i.note })),
          photos: photosByRoom[r.id] ?? [],
        })),
        landlordSigned,
        tenantSigned,
      };
    }

    return {
      kind: 'tenancy',
      docText: record.docText ?? [],
      tenantName: record.tenantName ?? '',
      propertyAddress,
      landlordSigned,
      tenantSigned,
    };
  }

  async submitTenantSignature(
    token: string,
    dto: { signerName: string; signatureDataUrl: string; otpCode: string },
    ip?: string,
  ) {
    const link = await this.prisma.tenancySignLink.findUnique({ where: { token } });
    if (!link) throw new NotFoundException('This signing link is invalid.');
    if (link.expiresAt < new Date()) throw new ForbiddenException('This signing link has expired.');
    if (link.usedAt) throw new ForbiddenException('This document has already been signed.');
    if (!dto.signerName?.trim() || !dto.signatureDataUrl) {
      throw new BadRequestException('A name and signature are required.');
    }

    // Finding #6: the OTP must be supplied in THIS request, not merely
    // verified at some earlier point - see requestSignOtp's comment for
    // why a persisted "verified" flag would defeat the point.
    if (!dto.otpCode?.trim()) {
      throw new BadRequestException('A signing code is required.');
    }
    if (!link.otpCode || !link.otpExpiresAt || link.otpExpiresAt < new Date()) {
      throw new ForbiddenException('No valid signing code - request a new one.');
    }
    if (link.otpAttempts >= QuestionService.SIGN_OTP_MAX_ATTEMPTS) {
      throw new ForbiddenException('Too many incorrect attempts - request a new code.');
    }
    if (link.otpCode !== dto.otpCode.trim()) {
      await this.prisma.tenancySignLink.update({
        where: { token },
        data: { otpAttempts: { increment: 1 } },
      });
      throw new ForbiddenException('Incorrect signing code.');
    }
    // Anchored allow-list, not just startsWith('data:image/') - an
    // unescaped version of this string later gets interpolated into an
    // <img src="..."> in the generated inventory PDF HTML, so anything
    // containing a quote could break out of the attribute (security
    // review, 13 Oct 2026).
    if (!/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dto.signatureDataUrl)) {
      throw new BadRequestException('Invalid signature image.');
    }

    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: link.passportQuestionId },
      include: { answer: true },
    });
    if (!question) throw new NotFoundException('Document not found.');

    const updatedJson = this.withUpdatedLatestRecord(question.answer?.answerJson, (record) => {
      record.audit = record.audit ?? {};
      record.audit.tenant = {
        name: dto.signerName.trim(),
        email: link.tenantEmail,
        signatureDataUrl: dto.signatureDataUrl,
        signedAt: new Date().toISOString(),
        ip: ip ?? null,
      };
    });

    await this.prisma.questionAnswer.upsert({
      where: { passportQuestionId: link.passportQuestionId },
      update: { answerJson: updatedJson },
      create: { passportQuestionId: link.passportQuestionId, answerJson: updatedJson },
    });
    await this.prisma.tenancySignLink.update({ where: { token }, data: { usedAt: new Date() } });

    return { success: true };
  }

  // Inline "you answered X, here's what that means" panel (client handoff,
  // 2026-09-29). Returns null when this question isn't mapped to source
  // content yet, or when this exact answer value has no guidance row -
  // the frontend just shows nothing in that case, same as today.
  async getGuidanceForAnswer(questionId: string, answerValue: unknown) {
    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      select: {
        questionTemplateId: true,
        passportSectionTask: { select: { passportSection: { select: { passportId: true } } } },
      },
    });
    if (!question) throw new NotFoundException('Question not found');
    return this.pathways.getGuidanceForQuestion(
      question.questionTemplateId,
      answerValue,
      question.passportSectionTask.passportSection.passportId,
    );
  }

  // Combined "what should the question screen show right after saving this
  // answer" lookup: inline guidance for the exact answer given, plus
  // whether it just opened (or previously opened) a guided pathway.
  async getGuidanceAndPathway(questionId: string, answerValue: unknown, userId: string) {
    const question = await this.prisma.passportQuestion.findUnique({
      where: { id: questionId },
      include: { passportSectionTask: { include: { passportSection: { select: { passportId: true } } } } },
    });
    if (!question) throw new NotFoundException('Question not found');
    const passportId = question.passportSectionTask.passportSection.passportId;
    const [guidance, journeyResult] = await Promise.all([
      this.pathways.getGuidanceForQuestion(question.questionTemplateId, answerValue, passportId),
      this.pathways.getJourneyForQuestion(passportId, userId, question.questionTemplateId),
    ]);
    return {
      guidance,
      journey: journeyResult?.journey ?? null,
      pathway: journeyResult?.pathway ?? null,
    };
  }
}
