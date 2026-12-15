import {
  Injectable,
  ForbiddenException,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { PassportEventsService } from './passport-events.service';
import { PassportEventType } from './passport-event-types';
import { PaymentService } from '../payment/payment.service';
import { PushService } from '../push/push.service';
import { ConversationsService } from '../conversations/conversations.service';
import { NotificationsService } from '../notifications/notifications.service';
import { FilesService } from '../files/files.service';
import { SHARE_LINK_DURATION_HOURS, ShareLinkDurationHours } from './dto/share.dto';
import { PUBLIC_BUCKETS, uploadsPathFrom } from '../common/storage';
import { assertKycVerified } from '../common/kyc';
import { resolveFrontendBaseUrl } from '../common/frontend-url';
import { escapeForEmail } from '../common/escape-html';
import { rewriteAnswerFileUrls } from '../common/answer-files';
import { resolveTenureFromPricePaid } from '../common/land-registry-tenure';
import {
  Passport,
  PassportSection,
  PassportSectionTask,
  QuestionTemplate,
  Prisma,
  SectionStatus,
} from '@prisma/client';

type PrismaTransactionClient = Prisma.TransactionClient;
import { TASK_DESCRIPTIONS, TASK_ORDERS } from '../constants/task-metadata';
import {
  loadAndComputePassportReadiness,
  PassportReadinessResult,
} from '../common/passport-readiness';
import OpenAI from 'openai';
import { Resend } from 'resend';

const BASE_URL = process.env.BASE_URL ?? 'http://localhost:3002';

interface GroupedQuestion {
  sectionKey: string;
  taskKey: string;
  template: QuestionTemplate;
}

// A collaborator grant's duration (Add Collaborator feature, client
// handoff, 2 Oct 2026): "until_removed" and "until_completion" both keep
// expiresAt null (until_completion has nothing that currently revokes
// access automatically — see the accessDuration schema comment); only
// "specific_date" actually sets a cutoff. Centralised here so every write
// path (add/invite/accept/update) resolves it the same way.
function resolveAccessDuration(
  accessDuration: string | undefined,
  expiresAt: string | undefined,
): { accessDuration?: string; expiresAt?: Date | null } {
  if (accessDuration === undefined) return {};
  if (accessDuration === 'specific_date') {
    return { accessDuration, expiresAt: expiresAt ? new Date(expiresAt) : null };
  }
  return { accessDuration, expiresAt: null };
}

@Injectable()
export class PassportService {
  private groq: OpenAI;
  private resend: Resend;
  private readonly EMAIL_FROM =
    process.env.RESEND_FROM ?? 'UMovingU <onboarding@resend.dev>';

  constructor(
    private prisma: PrismaService,
    private payments: PaymentService,
    private push: PushService,
    private conversations: ConversationsService,
    private notifications: NotificationsService,
    private files: FilesService,
    private events: PassportEventsService,
  ) {
    this.groq = new OpenAI({
      apiKey: process.env.GROQ_API_KEY,
      baseURL: 'https://api.groq.com/openai/v1',
    });
    this.resend = new Resend(process.env.RESEND_API_KEY ?? '');
  }

  /**
   * Frontend URL builder for links included in outbound emails. Delegates
   * to resolveFrontendBaseUrl() so email links point at whichever web
   * frontend actually triggered the action, when known (see
   * common/frontend-url.ts for why a single static URL can't be right
   * across 2 web frontends + the iOS app).
   */
  private frontendBaseUrl(requestOrigin?: string | null): string {
    return resolveFrontendBaseUrl(requestOrigin);
  }

  private async sendCollaboratorAddedEmail(params: {
    to: string;
    inviteeFirstName: string | null;
    ownerFirstName: string | null;
    ownerLastName: string | null;
    passportId: string;
    propertyAddressLine1: string | null;
    propertyPostcode: string | null;
    requestOrigin?: string | null;
  }) {
    if (!process.env.RESEND_API_KEY) return; // no-op if email isn't configured
    const link = `${this.frontendBaseUrl(params.requestOrigin)}/passportview/${params.passportId}`;
    const ownerName = escapeForEmail(
      [params.ownerFirstName, params.ownerLastName].filter(Boolean).join(' ') ||
        'The property owner',
    );
    const propertyLine = [params.propertyAddressLine1, params.propertyPostcode]
      .filter(Boolean)
      .join(', ');
    const greeting = params.inviteeFirstName
      ? `Hi ${escapeForEmail(params.inviteeFirstName)},`
      : 'Hi,';
    try {
      await this.resend.emails.send({
        from: this.EMAIL_FROM,
        to: params.to,
        subject: `${ownerName} added you as a collaborator on their Property Passport`,
        html: `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#ffffff;">
  <h2 style="color:#1f2024;font-size:22px;margin:0 0 12px;">You've been added as a collaborator</h2>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 16px;">${greeting}</p>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 20px;">
    <strong>${ownerName}</strong> has added you as a collaborator on the Property Passport
    ${propertyLine ? `for <strong>${propertyLine}</strong>` : ''}.
    You can now view and help complete the passport.
  </p>
  <div style="text-align:center;margin:28px 0;">
    <a href="${link}" style="display:inline-block;background:#00a19a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:12px;font-weight:700;font-size:15px;">Open the Passport</a>
  </div>
  <p style="color:#8f9094;font-size:13px;line-height:1.5;margin:0;">If the button doesn't work, paste this link into your browser:<br/><span style="word-break:break-all;color:#00857f;">${link}</span></p>
  <hr style="border:none;border-top:1px solid #e5e5ea;margin:24px 0;" />
  <p style="color:#b4b5b8;font-size:11px;text-align:center;margin:0;">You're receiving this because ${ownerName} added you on UMovingU.</p>
</div>`,
      });
    } catch (err) {
      // Non-blocking: collaborator record is already saved.
      // eslint-disable-next-line no-console
      console.warn(`[collaborator email] add failed for ${params.to}: ${(err as Error).message}`);
    }
  }

  private async sendCollaboratorRemovedEmail(params: {
    to: string;
    inviteeFirstName: string | null;
    ownerFirstName: string | null;
    ownerLastName: string | null;
    propertyAddressLine1: string | null;
    propertyPostcode: string | null;
  }) {
    if (!process.env.RESEND_API_KEY) return;
    const ownerName = escapeForEmail(
      [params.ownerFirstName, params.ownerLastName].filter(Boolean).join(' ') ||
        'The property owner',
    );
    const propertyLine = [params.propertyAddressLine1, params.propertyPostcode]
      .filter(Boolean)
      .join(', ');
    const greeting = params.inviteeFirstName
      ? `Hi ${escapeForEmail(params.inviteeFirstName)},`
      : 'Hi,';
    try {
      await this.resend.emails.send({
        from: this.EMAIL_FROM,
        to: params.to,
        subject: `Your access to a Property Passport was removed`,
        html: `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#ffffff;">
  <h2 style="color:#1f2024;font-size:22px;margin:0 0 12px;">Access removed</h2>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 16px;">${greeting}</p>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 20px;">
    <strong>${ownerName}</strong> has removed your collaborator access
    ${propertyLine ? `to the Property Passport for <strong>${propertyLine}</strong>` : 'to their Property Passport'}.
    You can no longer view or edit the passport.
  </p>
  <p style="color:#8f9094;font-size:13px;line-height:1.5;margin:0;">If you think this is a mistake, please get in touch with the property owner directly.</p>
  <hr style="border:none;border-top:1px solid #e5e5ea;margin:24px 0;" />
  <p style="color:#b4b5b8;font-size:11px;text-align:center;margin:0;">You're receiving this because ${ownerName} removed you on UMovingU.</p>
</div>`,
      });
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn(`[collaborator email] remove failed for ${params.to}: ${(err as Error).message}`);
    }
  }

  // Self-enforces access instead of relying on every caller to pair this
  // with a separate checkUserAccess() call first (there was only ever one
  // call site, and it already did - but that made this a landmine for
  // the next call site that forgets to, security review 2026-09-22, L9).
  async getPassport(passportId: string, viewerUserId: string) {
    const hasAccess = await this.checkUserAccess(passportId, viewerUserId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this passport');
    }
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        // Sibling passports created via convert-to-seller — used by the
        // landlord view to surface a "Selling passport linked" CTA.
        convertedTo: { select: { id: true, type: true } },
        // EPC auto-pull (client feedback item #3) — the Landlord
        // Passport's EPC card reads the property's own already-enriched
        // EPC data (same pipeline used property-wide) instead of asking
        // for a manual re-upload of a certificate we already have.
        property: {
          select: { epcRating: true, epcScore: true, lodgementDate: true, epcLmkKey: true },
        },
        // Both filtered to skipped: false — a section/question hidden by
        // tenure-dependent gating (dependsOn, or the Leasehold-section
        // add/remove reconciliation) should be fully invisible everywhere,
        // not just on the seller's own editing screen where this used to
        // be filtered client-side only (usePassportRuntime.ts) - that left
        // any other reader of this same tree, including a buyer's view,
        // unfiltered. Nothing is deleted underneath; this is read-time only.
        sections: {
          where: { skipped: false },
          orderBy: { order: 'asc' },
          include: {
            tasks: {
              orderBy: { order: 'asc' },
              include: {
                passportQuestions: {
                  where: { skipped: false },
                  include: {
                    questionTemplate: {
                      select: { id: true, type: true, title: true, description: true },
                    },
                    answer: true,
                  },
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (passport) {
      const isOwner = (passport as any).ownerId === viewerUserId;
      await this.filterAnswerFileUrls(
        passport,
        isOwner ? { kind: 'owner' } : { kind: 'collaborator', userId: viewerUserId },
      );
      this.resolveAnswerFileUrls(passport, viewerUserId);
    }

    return passport;
  }

  // ── Vault document-level access enforcement ─────────────────────────────
  // The owner always sees every document. A collaborator only sees
  // PUBLISHED documents plus ones explicitly granted to them
  // (DocumentAccessGrant) — previously collaborators saw every document
  // unfiltered, same as the owner. A buyer-unlock viewer only sees
  // PUBLISHED documents, and only if the owner has also left the Passport's
  // own Manage Visibility switch set to Public (`Passport.publicVisibility`
  // — client feedback, 2026-11-19: "if it is private, documents must never
  // be shared with anyone even if the passport is published [and bought]").
  // That switch is the master gate: it does not matter that buyer-unlock is
  // a self-service paid purchase, not an owner-confirmed send — a buyer who
  // already paid still sees nothing once the owner has flipped this to
  // Private, same as before they paid. (ELIGIBLE candidates don't apply to
  // buyer-unlock either way — that tier is for the owner-confirmed share/
  // publish review screen.) An anonymous share-link viewer sees whatever
  // was snapshotted into that link's ShareManifestDocument at share-creation
  // time, or PUBLISHED-only for links created before this feature existed
  // (no manifest rows) — unaffected by publicVisibility, since creating
  // that link was itself an explicit owner action.
  // Mutates the passport tree in place (matches resolveAnswerFileUrls'
  // existing pattern) — sets fileUrl (and answerJson.fileUrl/url) to null
  // rather than dropping the answer, since the question's text/JSON answer
  // (if any) still belongs to the normal Passport-answers flow.
  private async filterAnswerFileUrls(
    passport: any,
    ctx:
      | { kind: 'owner' }
      | { kind: 'collaborator'; userId: string }
      | { kind: 'buyer'; publicVisibility: boolean }
      | { kind: 'sharelink'; manifestIds: Set<string> | null },
  ): Promise<void> {
    if (ctx.kind === 'owner') return;

    let grantedIds: Set<string> | null = null;
    if (ctx.kind === 'collaborator') {
      const grants = await this.prisma.documentAccessGrant.findMany({
        where: { collaboratorUserId: ctx.userId, questionAnswerId: { not: null } },
        select: { questionAnswerId: true },
      });
      grantedIds = new Set(grants.map((g) => g.questionAnswerId as string));
    }

    for (const section of passport.sections ?? []) {
      for (const task of section.tasks ?? []) {
        for (const q of task.passportQuestions ?? []) {
          const answer = q.answer;
          if (!answer?.fileUrl) continue;

          const allowed =
            ctx.kind === 'collaborator'
              ? answer.accessLevel === 'PUBLISHED' || (grantedIds?.has(answer.id) ?? false)
              : ctx.kind === 'buyer'
                ? ctx.publicVisibility && answer.accessLevel === 'PUBLISHED'
                : ctx.manifestIds
                  ? ctx.manifestIds.has(answer.id)
                  : answer.accessLevel === 'PUBLISHED';

          if (!allowed) {
            answer.fileUrl = null;
            if (answer.answerJson && typeof answer.answerJson === 'object') {
              delete answer.answerJson.fileUrl;
              delete answer.answerJson.url;
            }
          }
        }
      }
    }
  }

  // Question-answer file fields (fileUrl, and answerJson.fileUrl/url for
  // MULTIPART parts) are stored as an /uploads/<bucket>/<file> path — bare
  // in S3/Azure mode, but prefixed with BASE_URL in disk mode (see
  // question.service.ts's uploadQuestionFile: `isRemoteMode ? relative :
  // BASE_URL+relative`), so both forms have to be recognised here. For a
  // PUBLIC bucket that's directly fetchable — main.ts statically mounts
  // those. But passport-docs (where every certificate/document upload
  // lands — see QuestionController's multer config) is NOT public, by
  // design: it holds user PII. An unsigned path to it 404s, which is
  // exactly the "can't view certificate" bug reported on the Landlord
  // Passport — every uploaded document was affected, not just the ones
  // tested.
  //
  // Fixed the same way documents.service.ts already does for the separate
  // `documents/` bucket: swap the raw path for a freshly-signed
  // /files/... URL (FilesService), scoped to whoever is viewing right
  // now — not the original uploader, so a collaborator or the owner
  // viewing later both get a URL valid for them. Mutates in place; this
  // runs once per request on an already-fetched tree, so no extra query.
  private resolveAnswerFileUrls(passport: any, viewerUserId: string) {
    const resolve = (url: string | null | undefined): string | null | undefined => {
      if (!url) return url;
      // Matches bare /uploads/... or absolute-with-any-host — see
      // uploadsPathFrom's own comment for why this can't be a strict
      // startsWith(current BASE_URL) check.
      const uploadsPath = uploadsPathFrom(url);
      if (!uploadsPath) return url; // already a full non-uploads URL (e.g. S3 public host) - leave as-is
      const bucket = uploadsPath.match(/^\/uploads\/([^/]+)\//)?.[1];
      if (!bucket || PUBLIC_BUCKETS.has(bucket)) return url;
      const relPath = uploadsPath.replace(/^\/uploads\//, '');
      return `${BASE_URL}${this.files.buildSignedUrl(relPath, viewerUserId)}`;
    };

    for (const section of passport.sections ?? []) {
      for (const task of section.tasks ?? []) {
        for (const q of task.passportQuestions ?? []) {
          const answer = q.answer;
          if (!answer) continue;
          if (answer.fileUrl) answer.fileUrl = resolve(answer.fileUrl);
          // Recurses into every nested file entry (e.g. a MULTIPART upload
          // part's { upload: [{ url }], <partKey>: 'attached' }), not just
          // a top-level answerJson.fileUrl/url - see rewriteAnswerFileUrls'
          // own comment for the bug this used to leave unfixed.
          if (answer.answerJson && typeof answer.answerJson === 'object') {
            answer.answerJson = rewriteAnswerFileUrls(answer.answerJson, resolve);
          }
        }
      }
    }
  }

  // Facts we already hold about the passport's property — the address the
  // passport was created for, plus whatever the enrichment pipeline (OS
  // Places / EPC / HM Land Registry) has attached to the linked Property
  // (UPRN, title number, type). Lets question screens pre-fill "what's the
  // address / UPRN / title number" instead of asking the owner to re-type
  // something we can look up. Falls back to the passport's own
  // addressLine1/postcode columns when there's no linked Property yet.
  async getPassportPropertyFacts(passportId: string, userId: string) {
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this passport');
    }
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: {
        addressLine1: true,
        postcode: true,
        property: {
          select: {
            addressLine1: true,
            city: true,
            postcode: true,
            uprn: true,
            titleNumber: true,
            propertyType: true,
          },
        },
      },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    const p = passport.property;
    return {
      addressLine1: p?.addressLine1 ?? passport.addressLine1 ?? null,
      city: p?.city ?? null,
      postcode: p?.postcode ?? passport.postcode ?? null,
      uprn: p?.uprn ?? null,
      titleNumber: p?.titleNumber ?? null,
      propertyType: p?.propertyType ?? null,
    };
  }

  // Jurisdiction guard (UMU_278 handoff, 2 Oct 2026): the seller passport
  // content pack - every QuestionAnswerGuidance row and ResolutionPathway
  // imported from it - explicitly covers England and Wales only ("Do not
  // apply England-only building-safety certificate steps to Wales or
  // extrapolate the pack to Scotland or Northern Ireland"). Resolves and
  // caches the property's nation via postcodes.io (free, no API key,
  // already used elsewhere in this app), then exposes a simple
  // supported/unsupported check the guidance/pathway layer can gate on.
  private async resolvePropertyNation(propertyId: string, postcode: string): Promise<string | null> {
    const existing = await this.prisma.property.findUnique({ where: { id: propertyId }, select: { nation: true } });
    if (existing?.nation) return existing.nation;
    try {
      const res = await fetch(`https://api.postcodes.io/postcodes/${encodeURIComponent(postcode.replace(/\s+/g, ''))}`);
      if (!res.ok) return null;
      const data = await res.json();
      const nation: string | undefined = data?.result?.country;
      if (!nation) return null;
      await this.prisma.property.update({ where: { id: propertyId }, data: { nation } });
      return nation;
    } catch {
      return null; // network hiccup - treat as unknown, never block on a failed lookup
    }
  }

  // Returns { nation, supported, notice }. `supported` is false only for a
  // confirmed Scotland/Northern Ireland property - an unresolved postcode
  // (no property on file, lookup failed) defaults to supported=true so a
  // transient issue never blocks a genuine England/Wales seller.
  async getJurisdiction(passportId: string, userId: string) {
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess) throw new ForbiddenException('You do not have access to this passport');

    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { propertyId: true, postcode: true, property: { select: { id: true, postcode: true } } },
    });
    if (!passport) throw new NotFoundException('Passport not found');

    const propertyId = passport.property?.id;
    const postcode = passport.property?.postcode ?? passport.postcode;
    const nation = propertyId ? await this.resolvePropertyNation(propertyId, postcode) : null;
    const unsupported = nation === 'Scotland' || nation === 'Northern Ireland';

    return {
      nation,
      supported: !unsupported,
      notice: unsupported
        ? `This passport's question guidance and resolution pathways are authored for England and Wales and do not apply in ${nation}. Answers are still saved, but the educational content shown may not reflect ${nation} law - a qualified local adviser should be used instead.`
        : null,
    };
  }

  // See PassportController.getPassportAccess for why this exists
  // separately from getPassportSections below.
  async getPassportAccess(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: {
        ownerId: true,
        collaborators: { where: { userId }, select: { permission: true } },
      },
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    const isOwner = passport.ownerId === userId;
    const collaboratorRow = passport.collaborators[0];
    if (!isOwner && !collaboratorRow) {
      throw new ForbiddenException('You do not have access to this passport');
    }
    return {
      isOwner,
      isCollaborator: !isOwner && !!collaboratorRow,
      permission: isOwner ? null : (collaboratorRow?.permission ?? 'view'),
    };
  }

  async getPassportSections(passportId: string, userId: string) {
    // Verify passport exists and user has access (owner or collaborator)
    const passportForAccess = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: {
        ownerId: true,
        collaborators: { where: { userId }, select: { sectionKeys: true, taskKeys: true } },
      },
    });
    if (!passportForAccess) throw new ForbiddenException('Passport not found');
    const isOwner = passportForAccess.ownerId === userId;
    const collaboratorRow = passportForAccess.collaborators[0];
    if (!isOwner && !collaboratorRow) {
      throw new ForbiddenException('You do not have access to this passport');
    }
    // A collaborator scoped to specific sections (Add Collaborator "Select
    // Sections" feature) only ever sees those - previously this field was
    // stored but never actually enforced here, so every collaborator saw
    // every section regardless of what they'd been granted. null means
    // full access (today's default for every collaborator added before
    // this field existed).
    const allowedSectionKeys =
      !isOwner && collaboratorRow?.sectionKeys
        ? new Set(collaboratorRow.sectionKeys as string[])
        : null;
    // Drill-down from sectionKeys (Add Collaborator "Section details" step):
    // { [sectionKey]: taskKey[] }. A section present here is narrowed to
    // only those tasks; a section absent here keeps every task once the
    // section itself is allowed. Owner always sees every task.
    const allowedTaskKeysBySection =
      !isOwner && collaboratorRow?.taskKeys
        ? (collaboratorRow.taskKeys as Record<string, string[]>)
        : null;

    // Fetch sections with tasks
    const sections = await this.prisma.passportSection.findMany({
      where: {
        passportId,
        ...(allowedSectionKeys ? { key: { in: [...allowedSectionKeys] } } : {}),
        // A collaborator never sees a section the owner has explicitly
        // marked Private, regardless of their section scope (handoff
        // §8.1: Private is owner-only, full stop). The owner themself
        // always sees everything, Private included, so they can manage it.
        ...(!isOwner ? { visibility: { not: 'PRIVATE' } } : {}),
      },
      include: {
        tasks: {
          include: {
            passportQuestions: {
              include: {
                answer: {
                  select: {
                    id: true,
                  },
                },
                questionTemplate: {
                  select: { points: true, readiness: true },
                },
              },
            },
          },
          orderBy: { order: 'asc' },
        },
      },
      orderBy: { order: 'asc' },
    });

    // Fetch section templates to get helpContent / helpVideoUrl
    const sectionKeys = sections.map((s) => s.key);
    const sectionTemplates = await this.prisma.sectionTemplate.findMany({
      where: { key: { in: sectionKeys } },
      select: { key: true, helpContent: true, helpVideoUrl: true },
    });
    const sectionTemplateMap = new Map(
      sectionTemplates.map((st) => [st.key, st]),
    );

    // Transform tasks to include question counts
    const transformedSections = sections.map((section) => {
      const template = sectionTemplateMap.get(section.key);
      const allowedTaskKeys = allowedTaskKeysBySection?.[section.key];
      const visibleTasks = allowedTaskKeys
        ? section.tasks.filter((t) => allowedTaskKeys.includes(t.key))
        : section.tasks;
      return {
        id: section.id,
        key: section.key,
        title: section.title,
        subtitle: section.subtitle,
        description: section.description,
        imageKey: section.imageKey,
        status: section.status,
        order: section.order,
        helpContent: template?.helpContent ?? null,
        helpVideoUrl: template?.helpVideoUrl ?? null,
        tasks: visibleTasks.map((task) => ({
          id: task.id,
          key: task.key,
          title: task.title,
          description: task.description,
          order: task.order,
          totalQuestions: task.passportQuestions.length,
          answeredQuestions: task.passportQuestions.filter(
            (q) => q.answer !== null,
          ).length,
          // Real reward-points totals for this task, sourced from
          // QuestionTemplate.points — feeds the "X pts earned / available"
          // display without the frontend needing to fetch the ledger.
          totalPoints: task.passportQuestions.reduce(
            (sum, q) => sum + (q.questionTemplate?.points ?? 0),
            0,
          ),
          earnedPoints: task.passportQuestions
            .filter((q) => q.answer !== null)
            .reduce((sum, q) => sum + (q.questionTemplate?.points ?? 0), 0),
          // True when this task holds at least one question that hard-
          // blocks publication (QuestionTemplate.readiness has a 'yes'
          // entry) — lets the task list badge "required to publish" so
          // sellers don't lose it among everything else. Deliberately a
          // static flag (not re-checking conditional-trigger state here)
          // — good enough for a list-level badge; the authoritative,
          // currently-applicable list is GET /passport/:id/readiness.
          hasPublishRequired: task.passportQuestions.some((q) => {
            const readiness = q.questionTemplate?.readiness;
            return (
              Array.isArray(readiness) &&
              readiness.some((r: any) => r?.blocksPublication === 'yes')
            );
          }),
        })),
      };
    });

    return transformedSections;
  }

  async createPassport(
    userId: string,
    addressLine1: string,
    postcode: string,
    propertyId?: string,
    opts: { type?: 'SELLER' | 'LANDLORD'; isHmo?: boolean; convertedFromId?: string } = {},
  ): Promise<{ passportId: string; status: string }> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new Error('User does not exist: ' + userId);

    // Phone is required to become a passport owner (needed for WhatsApp contact)
    if (!user.phone || !user.phone.trim()) {
      throw new BadRequestException(
        'A phone number is required on your profile before claiming a property passport. Please add your phone number in Profile → Personal Information.',
      );
    }

    // Property claims (propertyId set, not a landlord→seller convert) cost
    // us real money — Persona KYC and/or HM Land Registry Online Ownership
    // Verification — so they're paid. Payment happens BEFORE either of
    // those runs (the user pays for the verification service up front,
    // rather than us incurring the KYC/HMLR cost and then finding out they
    // won't pay), which in turn means the seller/landlord choice can't be
    // known yet either — the frontend now asks for it only once HM Land
    // Registry has actually verified ownership, via setPassportType()
    // below, right before activatePassport() seeds the passport's
    // sections. This row is created now in PENDING_PAYMENT with no type so
    // its id can be stamped into the PaymentIntent (PassportPayment.
    // passportId is a required FK) — KYC, HMLR, and the type choice are
    // all enforced later instead.
    if (propertyId && !opts.convertedFromId) {
      // Reuse an existing untyped pending claim for this (owner, property)
      // instead of creating a duplicate paid record — covers a refreshed
      // or re-entered attempt before payment (or before a type was ever
      // chosen) landing here again.
      const existingPending = await this.prisma.passport.findFirst({
        where: { propertyId, ownerId: userId, type: null, status: 'PENDING_PAYMENT' },
      });
      if (existingPending) {
        return { passportId: existingPending.id, status: existingPending.status };
      }

      const passport = await this.prisma.passport.create({
        data: {
          addressLine1,
          postcode,
          ownerId: userId,
          propertyId,
          status: 'PENDING_PAYMENT',
        },
      });

      await this.events.logEvent({
        passportId: passport.id,
        eventType: PassportEventType.PASSPORT_CLAIM_SUBMITTED,
        actorType: 'OWNER',
        actorId: userId,
        entityType: 'PASSPORT',
        entityId: passport.id,
        sourceType: 'OWNER_INPUT',
        visibilityClass: 'OWNER_ONLY',
        afterRef: { addressLine1, postcode, status: passport.status },
      });

      return { passportId: passport.id, status: passport.status };
    }

    // No propertyId (manual passport) or a landlord→seller convert: no
    // HMLR/fresh-KYC cost is incurred, stays free and instant as before —
    // still requires KYC to already be verified, since there's no later
    // activation step in this path to defer the check to, and the type IS
    // known upfront for these paths.
    assertKycVerified(user);

    const passportType = opts.type ?? 'SELLER';
    const isHmo = !!opts.isHmo;

    // Manual claim: at most one passport per (owner, property, type). Convert
    // flow bypasses this naturally — its target type is SELLER and the source
    // landlord passport sits on the same property unchanged.
    let propertyTenure: string | null = null;
    if (propertyId) {
      const existingSameType = await this.prisma.passport.findFirst({
        where: { propertyId, type: passportType as any },
      });
      if (existingSameType) {
        if (existingSameType.ownerId === userId) {
          // Returning the user's OWN existing passport — no KYC needed,
          // they already cleared it when they first claimed. Include
          // status so the frontend knows whether to resume payment
          // (PENDING_PAYMENT) or just open the passport.
          return { passportId: existingSameType.id, status: existingSameType.status };
        }
        throw new ForbiddenException(
          'This property already has a passport of this type owned by another user',
        );
      }
      // Fetch tenure so we can skip the leasehold section for non-leasehold properties
      const prop = await this.prisma.property.findUnique({
        where: { id: propertyId },
        select: { tenure: true },
      });
      propertyTenure = prop?.tenure ?? null;
    }

    const isLeasehold = this.isLeaseholdTenure(propertyTenure);

    const passport = await this.prisma.passport.create({
      data: {
        addressLine1,
        postcode,
        ownerId: userId,
        type: passportType as any,
        isHmo,
        ...(opts.convertedFromId ? { convertedFromId: opts.convertedFromId } : {}),
      },
    });

    await this.seedPassportContent(this.prisma as unknown as PrismaTransactionClient, passport.id, passportType, isHmo, isLeasehold, null);

    await this.events.logEvent({
      passportId: passport.id,
      eventType: PassportEventType.PASSPORT_CREATED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'PASSPORT',
      entityId: passport.id,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      afterRef: { addressLine1, postcode, type: passportType },
    });

    return {
      passportId: passport.id,
      status: passport.status,
    };
  }

  /**
   * Set the seller/landlord type (and HMO flag) on a PENDING_PAYMENT
   * property claim — called once HM Land Registry has verified ownership,
   * right before activatePassport(). Property claims no longer choose a
   * type at creation time (see createPassport() above), since payment now
   * happens before KYC/HMLR and the type genuinely isn't known that early.
   */
  async setPassportType(
    passportId: string,
    userId: string,
    type: 'SELLER' | 'LANDLORD',
    isHmo: boolean,
  ): Promise<{ passportId: string; status: string }> {
    const passport = await this.prisma.passport.findUnique({ where: { id: passportId } });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('You do not own this passport claim');
    }
    if (passport.status !== 'PENDING_PAYMENT') {
      // Already typed and activated (or a retried call) — nothing to do.
      return { passportId: passport.id, status: passport.status };
    }
    if (!passport.propertyId) {
      throw new BadRequestException('This passport has no associated property');
    }

    // Same dedupe the old upfront check used to do at createPassport() time
    // — moved here since type isn't known until now. If the claimant
    // already owns an active passport of this exact type on this property,
    // there's no need for a second one; hand back the existing one instead
    // (the newly-paid PENDING_PAYMENT row is left as-is — already charged,
    // not auto-refunded, same "no re-charge on retry, no auto-refund on a
    // dead-end" policy as everywhere else in this flow).
    const existingSameType = await this.prisma.passport.findFirst({
      where: { propertyId: passport.propertyId, type, id: { not: passport.id } },
    });
    if (existingSameType) {
      if (existingSameType.ownerId === userId) {
        return { passportId: existingSameType.id, status: existingSameType.status };
      }
      throw new ForbiddenException(
        'This property already has a passport of this type owned by another user',
      );
    }

    await this.prisma.passport.update({
      where: { id: passport.id },
      data: { type, isHmo },
    });

    return { passportId: passport.id, status: passport.status };
  }

  /**
   * Confirm the owner-claim payment for a PENDING_PAYMENT passport and
   * seed its sections/tasks/questions. Called by the frontend right after
   * Stripe confirms the card payment from createOwnerClaimPaymentIntent.
   *
   * Idempotent: calling it again on an already-activated passport just
   * returns the id, so a retried/duplicate frontend call is harmless.
   */
  async activatePassport(passportId: string, userId: string): Promise<{ passportId: string }> {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('You do not own this passport claim');
    }
    if (passport.status !== 'PENDING_PAYMENT') {
      return { passportId: passport.id };
    }

    const paid = await this.payments.hasSuccessfulPayment(userId, passportId);
    if (!paid) {
      throw new ForbiddenException(
        'Payment required - call POST /payment/create-claim-intent first and complete the Stripe charge.',
      );
    }

    // KYC + HM Land Registry ownership checks were deferred from
    // createPassport() to here — payment now happens first, so these are
    // the gates that actually decide whether the paid claim gets to
    // activate. A user who's paid but hasn't finished KYC/HMLR yet just
    // gets sent back to finish those; the paid PENDING_PAYMENT passport
    // waits for them (no re-charge on retry).
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('User not found');
    assertKycVerified(user);

    let propertyTenure: string | null = null;
    let tenureSourceForSeed: string | null = null;
    let tenureResolvedAtForSeed: Date | null = null;
    let pricePaidPropTypeForSeed: string | null = null;
    let ovId: string | null = null;
    let ovHasPassportId = true;
    if (passport.propertyId) {
      const ov = await this.prisma.ownershipVerification.findUnique({
        where: {
          propertyId_userId: { propertyId: passport.propertyId, userId },
        },
      });
      if (!ov || ov.status !== 'VERIFIED') {
        throw new BadRequestException(
          'Ownership has not been verified against HM Land Registry yet.',
        );
      }
      ovId = ov.id;
      ovHasPassportId = !!ov.passportId;

      const prop = await this.prisma.property.findUnique({
        where: { id: passport.propertyId },
        select: { tenure: true, addressLine1: true, postcode: true },
      });
      propertyTenure = prop?.tenure ?? null;

      // Mandatory tenure gate: HM Land Registry's Owner/Occupier
      // Verification API above only confirms who owns the property, never
      // its tenure, and EPC's "tenure" field is occupancy status, not
      // legal tenure - so this is the ONLY point where real tenure can
      // still resolve automatically before falling back to self-declare.
      // Must happen before the check below, not after, or every property
      // with no Land Registry match would get silently treated as
      // freehold forever instead of being asked.
      if (!propertyTenure && prop) {
        const resolved = await resolveTenureFromPricePaid(
          prop.postcode,
          prop.addressLine1,
        );
        if (resolved) {
          propertyTenure = resolved.tenure;
          tenureSourceForSeed = 'LAND_REGISTRY_PPD';
          tenureResolvedAtForSeed = new Date();
          pricePaidPropTypeForSeed = resolved.propType;
          await this.prisma.property.update({
            where: { id: passport.propertyId },
            data: {
              tenure: resolved.tenure,
              tenureSource: tenureSourceForSeed,
              tenureResolvedAt: tenureResolvedAtForSeed,
            },
          });
        }
      } else if (propertyTenure) {
        const propWithSource = await this.prisma.property.findUnique({
          where: { id: passport.propertyId },
          select: { tenureSource: true, tenureResolvedAt: true },
        });
        tenureSourceForSeed = propWithSource?.tenureSource ?? null;
        tenureResolvedAtForSeed = propWithSource?.tenureResolvedAt ?? null;
      }

      if (!propertyTenure) {
        throw new BadRequestException(
          'Tenure could not be resolved automatically - call POST /property/:id/self-declare with your tenure before issuing the passport.',
        );
      }
    }
    const isLeasehold = this.isLeaseholdTenure(propertyTenure);

    // Property claims don't get a type at creation anymore (see
    // createPassport()) — the frontend calls setPassportType() once HMLR
    // verifies, before this. Manual/convert passports always have one from
    // creation, so this only ever fires for a property claim activated out
    // of order (shouldn't happen via the normal flow).
    if (!passport.type) {
      throw new BadRequestException(
        'Passport type has not been chosen yet - call POST /passport/:id/set-type first.',
      );
    }

    // Everything from here on runs inside a single DB transaction, with the
    // passport row explicitly locked (`FOR UPDATE`) for its duration. This
    // closes a race where two near-simultaneous activate calls (double-click,
    // client retry-on-timeout) could both pass the PENDING_PAYMENT check
    // above, both start seeding sections/tasks/questions, and leave a
    // partially-seeded passport permanently stuck (the retry would then hit
    // a duplicate-key error on the very first already-created section and
    // fail forever, with status never reaching IN_PROGRESS). Locking the row
    // serializes concurrent callers: the loser blocks until the winner's
    // transaction commits, then re-checks status and finds it's no longer
    // PENDING_PAYMENT, so it just returns. If seeding fails partway for any
    // reason, the whole transaction rolls back and status stays
    // PENDING_PAYMENT, so a retry starts clean instead of wedging.
    // (security review 2026-09-25)
    // seedPassportContent below does ~120 sequential writes (one per
    // section/task, batched per-task for questions) against a remote
    // Postgres instance - comfortably past Prisma's 5s default interactive-
    // transaction timeout on real network latency (seen as a P2028
    // "transaction not found" error once the deadline hit mid-loop).
    return this.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ status: string }[]>`
        SELECT status FROM "Passport" WHERE id = ${passportId} FOR UPDATE
      `;
      if (!locked[0] || locked[0].status !== 'PENDING_PAYMENT') {
        // Lost the race — another concurrent call already activated this
        // passport (or it changed state some other way). Nothing to do.
        return { passportId: passport.id };
      }

      if (ovId && !ovHasPassportId) {
        await tx.ownershipVerification.update({
          where: { id: ovId },
          data: { passportId: passport.id },
        });
      }

      await this.seedPassportContent(tx, passport.id, passport.type as string, passport.isHmo, isLeasehold, {
        tenure: propertyTenure as string,
        source: tenureSourceForSeed,
        resolvedAt: tenureResolvedAtForSeed,
        pricePaidPropType: pricePaidPropTypeForSeed,
      });
      await tx.passport.update({
        where: { id: passport.id },
        data: { status: 'IN_PROGRESS' },
      });

      await this.events.logEvent(
        {
          passportId: passport.id,
          eventType: PassportEventType.PASSPORT_ACTIVATED,
          actorType: 'OWNER',
          actorId: userId,
          entityType: 'PASSPORT',
          entityId: passport.id,
          sourceType: 'OWNER_INPUT',
          visibilityClass: 'OWNER_ONLY',
          afterRef: { status: 'IN_PROGRESS' },
        },
        tx,
      );

      return { passportId: passport.id };
    }, { timeout: 20000 });
  }

  /**
   * Seed a freshly-created passport's sections, tasks, and questions from
   * the current SectionTemplate/QuestionTemplate set. Extracted from
   * createPassport so activatePassport can defer this work until an
   * owner-claim payment has actually succeeded — a PENDING_PAYMENT
   * passport that never gets paid for stays empty rather than wasting
   * ~80 question-template writes.
   */
  /** Title-Case tenure value -> the Ownership Profile CHIPS question's own
   * (inconsistently-cased, snake_case-ish) option values - see seed.ts's
   * `give_your_home_a_story` task, order 4. Kept as an explicit map rather
   * than a slugify() because the seed data's casing is itself inconsistent
   * and already has live QuestionAnswer rows depending on it unchanged. */
  static readonly TENURE_TO_CHIPS_VALUE: Record<string, string> = {
    Freehold: 'freehold',
    'Share of Freehold': 'share_of_freehold',
    Leasehold: 'Leasehold',
    Commonhold: 'Commonhold',
    'Shared Ownership': 'shared_ownership',
    'Flying Freehold': 'flying_freehold',
  };

  /** Title-Case property type (from OS Places' osClassToPropertyType or
   * Land Registry Price Paid's propType mapping) -> the "Specify what type
   * of property you are selling" CHIPS part's option values. Only the
   * confident matches are mapped; anything else (Residential/Commercial/
   * Other - too vague to guess a specific option) is left unprefilled. */
  private static readonly PROPERTY_TYPE_TO_CHIPS_VALUE: Record<string, string> = {
    Detached: 'detached',
    'Semi-Detached': 'semi_detached',
    Terraced: 'terraced',
    Flat: 'flat',
    'Flat/Maisonette': 'flat',
    Bungalow: 'bungalow',
  };

  private async seedPassportContent(
    tx: PrismaTransactionClient,
    passportId: string,
    passportType: string,
    isHmo: boolean,
    isLeasehold: boolean,
    tenureInfo: {
      tenure: string;
      source: string | null;
      resolvedAt: Date | null;
      pricePaidPropType?: string | null;
    } | null,
  ): Promise<void> {
    // Belt-and-braces filter: prefer the section/template `type` column, but
    // also gate by key prefix so a landlord passport can never accidentally
    // be seeded with seller sections (or vice-versa) if the type column is
    // wrong / missing. Landlord templates use the `landlord_` prefix.
    const isLandlord = passportType === 'LANDLORD';
    const keyPrefixMatches = (key: string) =>
      isLandlord ? key.startsWith('landlord_') : !key.startsWith('landlord_');

    const allTemplates = await tx.questionTemplate.findMany({
      orderBy: [{ sectionKey: 'asc' }, { taskKey: 'asc' }, { order: 'asc' }],
    });
    const templates = allTemplates.filter((t) => keyPrefixMatches(t.sectionKey));

    // Group templates by section and task
    const groupedBySection = this.groupTemplatesBySection(templates);

    // Fetch section templates in display order, then filter by key prefix.
    const allSectionTemplates = await tx.sectionTemplate.findMany({
      orderBy: { order: 'asc' },
    });
    const sectionTemplates = allSectionTemplates.filter((st) =>
      keyPrefixMatches(st.key),
    );

    // Build every section/task/question row in memory first, with ids
    // generated client-side, then write each level in ONE createMany call.
    // The previous version did one sequential `create()` per section, per
    // task, AND per question - ~450 awaited round trips for a seller
    // passport (~18 sections, ~50 tasks, ~300 questions). Against this
    // remote Postgres instance's real network latency, that blew first
    // Prisma's 5s default interactive-transaction timeout, then a
    // generously-raised 20s one (P2028 "transaction not found"/"already
    // closed" - see the seedPassportContent caller). Three bulk inserts
    // instead of ~450 sequential ones is the actual fix; the raised
    // timeout above stays as a safety margin, not the primary fix.
    const sectionRows: Array<{
      id: string;
      passportId: string;
      key: string;
      title: string;
      subtitle: string | null;
      description: string | null;
      imageKey: string | null;
      order: number;
      status: SectionStatus;
    }> = [];
    const taskRows: Array<{
      id: string;
      passportSectionId: string;
      key: string;
      title: string;
      description: string | null;
      order: number;
    }> = [];
    const questionRows: Array<{
      id: string;
      passportSectionTaskId: string;
      questionTemplateId: string;
    }> = [];
    const prefillRows: Array<{
      passportQuestionId: string;
      answerText: string | null;
      answerJson: any;
      prefillSource: string | null;
      prefillSourceDate: Date | null;
      locked: boolean;
    }> = [];

    // Already-known property data to prefill from, fetched once up front.
    // Property type/council tax come from OS Places + EPC lookups done
    // earlier in the claim flow; tenureInfo is passed in by the caller
    // since activatePassport just resolved it moments ago.
    let propertyTypeForSeed: { value: string; source: string } | null = null;
    let councilTaxBandForSeed: string | null = null;
    if (tenureInfo) {
      const passportRow = await tx.passport.findUnique({
        where: { id: passportId },
        select: { propertyId: true },
      });
      if (passportRow?.propertyId) {
        const property = await tx.property.findUnique({
          where: { id: passportRow.propertyId },
          select: { propertyType: true, councilTaxBand: true },
        });
        if (property?.propertyType) {
          propertyTypeForSeed = { value: property.propertyType, source: 'OS_PLACES' };
        } else if (tenureInfo.pricePaidPropType) {
          propertyTypeForSeed = {
            value: tenureInfo.pricePaidPropType,
            source: 'LAND_REGISTRY_PPD',
          };
        }
        councilTaxBandForSeed = property?.councilTaxBand ?? null;
      }
    }

    for (const sectionTemplate of sectionTemplates) {
      const sectionKey = sectionTemplate.key;
      const tasksForSection = groupedBySection.get(sectionKey);

      // Skip the leasehold section for non-leasehold properties (seller only)
      if (sectionKey === 'leasehold' && !isLeasehold) continue;

      // Skip conditional sections that don't match this passport's flags.
      // Currently only "isHmo" is wired (PAT testing, HMO licence).
      if (sectionTemplate.conditionalKey === 'isHmo' && !isHmo) continue;

      // Determine section status (first by order is ACTIVE, rest are LOCKED)
      const sectionStatus = sectionTemplate.order === 1 ? 'ACTIVE' : 'LOCKED';
      const sectionId = randomUUID();

      sectionRows.push({
        id: sectionId,
        passportId,
        key: sectionKey,
        title: sectionTemplate.title,
        subtitle: sectionTemplate.subtitle,
        description: sectionTemplate.description,
        imageKey: sectionTemplate.icon,
        order: sectionTemplate.order,
        status: sectionStatus,
      });

      if (!tasksForSection) continue;

      // Sort tasks by TASK_ORDERS before creating them
      const sortedTasks = [...tasksForSection.entries()].sort(
        ([keyA], [keyB]) => {
          const orderA = TASK_ORDERS[sectionKey]?.[keyA] ?? 999;
          const orderB = TASK_ORDERS[sectionKey]?.[keyB] ?? 999;
          return orderA - orderB;
        },
      );

      for (const [taskKey, questions] of sortedTasks) {
        const taskDescription =
          TASK_DESCRIPTIONS[sectionKey]?.[taskKey] || null;
        const taskOrder = TASK_ORDERS[sectionKey]?.[taskKey] || 999;
        const taskId = randomUUID();

        taskRows.push({
          id: taskId,
          passportSectionId: sectionId,
          key: taskKey,
          title: this.formatTaskKey(taskKey),
          description: taskDescription,
          order: taskOrder,
        });

        for (const groupedQ of questions) {
          const questionId = randomUUID();
          questionRows.push({
            id: questionId,
            passportSectionTaskId: taskId,
            questionTemplateId: groupedQ.template.id,
          });

          // Prefill known-answer questions at seed time, sourced from data
          // already fetched for this property (tenure, property type) -
          // see the user-facing disclaimer the frontend renders from
          // prefillSource/prefillSourceDate. Identified by the same
          // (sectionKey, taskKey, order) addressing the help-content map
          // uses, since QuestionTemplate rows are shared/global.
          const t = groupedQ.template;
          if (
            tenureInfo &&
            t.sectionKey === 'ownershipProfile' &&
            t.taskKey === 'give_your_home_a_story' &&
            t.order === 4
          ) {
            const chipsValue = PassportService.TENURE_TO_CHIPS_VALUE[tenureInfo.tenure];
            if (chipsValue) {
              prefillRows.push({
                passportQuestionId: questionId,
                answerText: chipsValue,
                answerJson: null,
                prefillSource: tenureInfo.source,
                prefillSourceDate: tenureInfo.resolvedAt,
                // Only the tenure question locks - Land Registry can only
                // tell Freehold from "some leasehold", not the exact
                // subtype, so this always ships with the correction UI,
                // never as a silent, uncorrectable guess.
                locked: true,
              });
            }
          } else if (
            tenureInfo &&
            t.sectionKey === 'ownershipProfile' &&
            t.taskKey === 'give_your_home_a_story' &&
            t.order === 9 &&
            propertyTypeForSeed
          ) {
            const chipsValue =
              PassportService.PROPERTY_TYPE_TO_CHIPS_VALUE[propertyTypeForSeed.value];
            if (chipsValue) {
              prefillRows.push({
                passportQuestionId: questionId,
                answerText: null,
                answerJson: { property_type: chipsValue },
                prefillSource: propertyTypeForSeed.source,
                prefillSourceDate: null,
                locked: false,
              });
            }
          } else if (
            tenureInfo &&
            t.sectionKey === 'ownershipProfile' &&
            t.taskKey === 'give_your_home_a_story' &&
            t.order === 2 &&
            councilTaxBandForSeed
          ) {
            prefillRows.push({
              passportQuestionId: questionId,
              answerText: councilTaxBandForSeed,
              answerJson: null,
              prefillSource: 'EPC_REGISTER',
              prefillSourceDate: null,
              locked: false,
            });
          }
        }
      }
    }

    if (sectionRows.length) await tx.passportSection.createMany({ data: sectionRows });
    if (taskRows.length) await tx.passportSectionTask.createMany({ data: taskRows });
    if (questionRows.length) await tx.passportQuestion.createMany({ data: questionRows });
    if (prefillRows.length) await tx.questionAnswer.createMany({ data: prefillRows });
  }

  /**
   * Pure read, no writes — tells the caller what a tenure correction would
   * do to the Leasehold section, so the frontend can show "this will add/
   * remove the Leasehold section" before the seller confirms the change.
   */
  async previewTenureChange(
    passportId: string,
    newTenure: string,
  ): Promise<{ willAddSection: boolean; willRemoveSection: boolean }> {
    const willBeLeasehold = this.isLeaseholdTenure(newTenure);
    const existingSection = await this.prisma.passportSection.findUnique({
      where: { passportId_key: { passportId, key: 'leasehold' } },
      select: { skipped: true },
    });
    const currentlyVisible = !!existingSection && !existingSection.skipped;

    return {
      willAddSection: willBeLeasehold && !currentlyVisible,
      willRemoveSection: !willBeLeasehold && currentlyVisible,
    };
  }

  /**
   * Adds the Leasehold section on the fly (first time it's ever become
   * applicable for this passport) or soft-hides/restores it (every time
   * after) when a post-issuance tenure correction changes whether it
   * applies. Never deletes a section or its answers — matches
   * PassportQuestion.skipped's own "hidden, not destroyed" behaviour, so
   * correcting tenure back and forth restores exactly what was there.
   */
  async applyTenureSectionReconciliation(
    passportId: string,
    newTenure: string,
  ): Promise<{ sectionAdded: boolean; sectionRemoved: boolean }> {
    const willBeLeasehold = this.isLeaseholdTenure(newTenure);
    const existingSection = await this.prisma.passportSection.findUnique({
      where: { passportId_key: { passportId, key: 'leasehold' } },
    });

    if (willBeLeasehold && !existingSection) {
      const sectionTemplate = await this.prisma.sectionTemplate.findUnique({
        where: { key: 'leasehold' },
      });
      if (!sectionTemplate) return { sectionAdded: false, sectionRemoved: false };

      const templates = await this.prisma.questionTemplate.findMany({
        where: { sectionKey: 'leasehold' },
        orderBy: [{ taskKey: 'asc' }, { order: 'asc' }],
      });
      const groupedBySection = this.groupTemplatesBySection(templates);
      const tasksForSection = groupedBySection.get('leasehold');

      const otherSections = await this.prisma.passportSection.findMany({
        where: { passportId },
        select: { order: true },
      });
      const maxOrder = Math.max(0, ...otherSections.map((s) => s.order));

      await this.prisma.$transaction(async (tx) => {
        const sectionId = randomUUID();
        await tx.passportSection.create({
          data: {
            id: sectionId,
            passportId,
            key: 'leasehold',
            title: sectionTemplate.title,
            subtitle: sectionTemplate.subtitle,
            description: sectionTemplate.description,
            imageKey: sectionTemplate.icon,
            // Appended at the end rather than its template order, since
            // every other section's order/status was already fixed at
            // issuance — this is arriving mid-passport.
            order: maxOrder + 1,
            status: 'ACTIVE',
          },
        });

        if (!tasksForSection) return;
        const sortedTasks = [...tasksForSection.entries()].sort(
          ([keyA], [keyB]) => {
            const orderA = TASK_ORDERS['leasehold']?.[keyA] ?? 999;
            const orderB = TASK_ORDERS['leasehold']?.[keyB] ?? 999;
            return orderA - orderB;
          },
        );
        for (const [taskKey, questions] of sortedTasks) {
          const taskId = randomUUID();
          await tx.passportSectionTask.create({
            data: {
              id: taskId,
              passportSectionId: sectionId,
              key: taskKey,
              title: this.formatTaskKey(taskKey),
              description: TASK_DESCRIPTIONS['leasehold']?.[taskKey] || null,
              order: TASK_ORDERS['leasehold']?.[taskKey] || 999,
            },
          });
          await tx.passportQuestion.createMany({
            data: questions.map((groupedQ) => ({
              passportSectionTaskId: taskId,
              questionTemplateId: groupedQ.template.id,
            })),
          });
        }
      });

      return { sectionAdded: true, sectionRemoved: false };
    }

    if (willBeLeasehold && existingSection?.skipped) {
      await this.prisma.passportSection.update({
        where: { id: existingSection.id },
        data: { skipped: false },
      });
      return { sectionAdded: true, sectionRemoved: false };
    }

    if (!willBeLeasehold && existingSection && !existingSection.skipped) {
      await this.prisma.passportSection.update({
        where: { id: existingSection.id },
        data: { skipped: true },
      });
      return { sectionAdded: false, sectionRemoved: true };
    }

    return { sectionAdded: false, sectionRemoved: false };
  }

  /**
   * Landlord → Seller conversion. Creates a SELLER passport on the same
   * property (the unique constraint allows it because type differs), links
   * it back to the source landlord passport via convertedFromId, and pre-
   * marks the seller passport's "transferable" sections as ACTIVE so the UI
   * can badge them with "transferred from your letting passport".
   *
   * The two passports remain independent — editing one does not change the
   * other. Either can be deleted later without affecting its sibling.
   */
  async convertLandlordToSeller(
    landlordPassportId: string,
    userId: string,
  ): Promise<{ passportId: string; transferredSectionKeys: string[] }> {
    const source = await this.prisma.passport.findUnique({
      where: { id: landlordPassportId },
    });
    if (!source) throw new NotFoundException('Landlord passport not found');
    if (source.ownerId !== userId) {
      throw new ForbiddenException('You do not own this passport');
    }
    if (source.type !== 'LANDLORD') {
      throw new BadRequestException(
        'Only landlord passports can be converted to seller passports',
      );
    }

    // Refuse if a seller passport already exists for this property + owner.
    if (source.propertyId) {
      const existingSeller = await this.prisma.passport.findFirst({
        where: {
          ownerId: userId,
          propertyId: source.propertyId,
          type: 'SELLER',
        },
      });
      if (existingSeller) {
        return {
          passportId: existingSeller.id,
          transferredSectionKeys: [],
        };
      }
    }

    // Create the new seller passport in the standard way.
    const created = await this.createPassport(
      userId,
      source.addressLine1,
      source.postcode,
      source.propertyId ?? undefined,
      { type: 'SELLER', convertedFromId: source.id },
    );

    // Section keys that carry compliance/insurance data over from letting
    // into the seller passport's "transferable" sections. These match the
    // transfer map in the prototype landlord-passport1.html.
    const transferableSourceKeys = ['gas', 'eicr', 'epc', 'alarms', 'insurance', 'rtr'];
    const transferableTargetKeys = [
      'services',
      'environmental',
      'insurance', // seller-side insurance section key
      'occupiers',
    ];

    // Mark target sections as ACTIVE so they're highlighted in the seller
    // passport view as "transferred — review and confirm".
    await this.prisma.passportSection.updateMany({
      where: {
        passportId: created.passportId,
        key: { in: transferableTargetKeys },
      },
      data: { status: 'ACTIVE' as any },
    });

    return {
      passportId: created.passportId,
      transferredSectionKeys: transferableSourceKeys.filter(Boolean),
    };
  }

  /**
   * Returns true for any tenure value that needs the Leasehold section's
   * lease-term/ground-rent/service-charge disclosures. Share of Freehold
   * flats genuinely hold a lease (plus a share in the freehold company) so
   * they qualify too — previously missed by the plain 'leasehold' substring
   * check. Commonhold and Flying Freehold deliberately do NOT qualify:
   * Commonhold has its own separate disclosure path (the commonhold
   * statement/unit-assessment questions already in Ownership Profile), and
   * Flying Freehold is a freehold with support/access covenants, not lease
   * terms.
   */
  private isLeaseholdTenure(tenure: string | null): boolean {
    if (!tenure) return false;
    const t = tenure.toLowerCase();
    return t.includes('leasehold') || t.includes('share of freehold') || t === 'l';
  }

  private formatTaskKey(key: string): string {
    return key
      .split('_')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  private groupTemplatesBySection(
    templates: QuestionTemplate[],
  ): Map<string, Map<string, GroupedQuestion[]>> {
    const grouped = new Map<string, Map<string, GroupedQuestion[]>>();

    for (const template of templates) {
      if (!grouped.has(template.sectionKey)) {
        grouped.set(template.sectionKey, new Map());
      }

      const tasksInSection = grouped.get(template.sectionKey)!;

      if (!tasksInSection.has(template.taskKey)) {
        tasksInSection.set(template.taskKey, []);
      }

      tasksInSection.get(template.taskKey)!.push({
        sectionKey: template.sectionKey,
        taskKey: template.taskKey,
        template,
      });
    }

    return grouped;
  }

  // Get all passports the user owns or collaborates on. Each row is
  // tagged with `isOwner` so the collections screen can gate destructive
  // actions (only the owner can delete a passport; a collaborator has
  // edit rights but not admin rights).
  async getUserPassports(userId: string) {
    // PENDING_PAYMENT is a draft row (claim started, payment/verification
    // never completed) - never a real, issued passport, so it must never
    // appear in "my passports". Client bug report, 2026-10-08: a user who
    // started a claim and backed out before paying still saw the property
    // listed under their account, and opening it round-tripped through
    // passportview before redirecting back into the claim flow.
    const owned = await this.prisma.passport.findMany({
      where: { ownerId: userId, status: { not: 'PENDING_PAYMENT' } },
      select: {
        id: true,
        addressLine1: true,
        postcode: true,
        status: true,
        type: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    const collaborated = await this.prisma.passportCollaborator.findMany({
      where: { userId, passport: { status: { not: 'PENDING_PAYMENT' } } },
      include: {
        passport: {
          select: {
            id: true,
            addressLine1: true,
            postcode: true,
            status: true,
            type: true,
            createdAt: true,
          },
        },
      },
    });

    const result: Array<
      (typeof owned)[number] & { isOwner: boolean }
    > = owned.map((p) => ({ ...p, isOwner: true }));
    for (const c of collaborated) {
      if (!result.find((p) => p.id === c.passport.id)) {
        result.push({ ...c.passport, isOwner: false });
      }
    }
    return result;
  }

  // Get all the user's purchased buyer-access records (the "Watching" list)
  async getBuyerAccessList(userId: string) {
    const rows = await this.prisma.buyerPassportAccess.findMany({
      where: { userId },
      include: {
        passport: {
          select: {
            id: true,
            type: true,
            addressLine1: true,
            postcode: true,
            status: true,
            propertyId: true,
            property: {
              select: {
                id: true,
                imageUrl: true,
                addressLine1: true,
                postcode: true,
                bedrooms: true,
                propertyType: true,
                epcRating: true,
              },
            },
          },
        },
      },
      orderBy: { unlockedAt: 'desc' },
    });

    return rows.map((r) => ({
      id: r.id,
      passportId: r.passportId,
      // Type of the passport that was actually purchased (SELLER/LANDLORD) -
      // the frontend uses this to show the matching cover art instead of a
      // generic "Buyer Passport" cover for every row.
      type: r.passport?.type ?? null,
      propertyId: r.passport?.propertyId ?? null,
      addressLine1: r.passport?.addressLine1 ?? '',
      postcode: r.passport?.postcode ?? '',
      status: r.passport?.status ?? null,
      property: r.passport?.property ?? null,
      purchasedAt: r.unlockedAt,
    }));
  }

  // A "specific_date" grant (Add Collaborator "access duration", client
  // handoff 2 Oct 2026) stops counting as access once expiresAt has
  // passed — fixed per security retest finding P4 (expiresAt was stored
  // and shown in the UI but never actually checked here).
  private isCollaboratorAccessExpired(collaborator: { expiresAt: Date | null }): boolean {
    return !!collaborator.expiresAt && collaborator.expiresAt.getTime() <= Date.now();
  }

  // Check if user has access to passport (owner or collaborator)
  async checkUserAccess(passportId: string, userId: string): Promise<boolean> {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        collaborators: {
          where: { userId },
        },
      },
    });

    if (!passport) {
      return false;
    }

    if (passport.ownerId === userId) return true;

    const collaborator = passport.collaborators[0];
    return !!collaborator && !this.isCollaboratorAccessExpired(collaborator);
  }

  // Read access is checkUserAccess() above; this is the write-side check
  // (Add Collaborator permission levels, client handoff, 2 Oct 2026) - the
  // owner can always write. A collaborator's permission is "view" (no
  // writes at all), "view_add" (can answer a currently-unanswered
  // question, never change one that already has an answer, regardless of
  // who wrote it), or "view_add_update_own" (can also change an answer
  // they themselves last wrote - never someone else's, including the
  // owner's). The caller passes whether the question already has an
  // answer and, if so, who last wrote it, since only it has that context.
  async checkWriteAccess(
    passportId: string,
    userId: string,
    existingAnswer: { lastEditedByUserId: string | null } | null,
  ): Promise<{ allowed: boolean; isOwner: boolean }> {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: { collaborators: { where: { userId } } },
    });
    if (!passport) return { allowed: false, isOwner: false };
    if (passport.ownerId === userId) return { allowed: true, isOwner: true };

    const collaborator = passport.collaborators[0];
    if (!collaborator || this.isCollaboratorAccessExpired(collaborator)) {
      return { allowed: false, isOwner: false };
    }

    const permission = collaborator.permission ?? 'view';
    if (permission === 'view') return { allowed: false, isOwner: false };
    if (!existingAnswer) return { allowed: true, isOwner: false }; // adding new info — both view_add and view_add_update_own may
    if (permission === 'view_add_update_own') {
      return { allowed: existingAnswer.lastEditedByUserId === userId, isOwner: false };
    }
    return { allowed: false, isOwner: false }; // view_add: existing answer, not theirs to change
  }

  // Step 1 of the interactive "Add collaborator" flow (client request,
  // 2026-09-30): before showing the role/access fields, the owner checks
  // whether the typed email belongs to an existing account. Owner-only,
  // same gate as addCollaborator itself.
  async checkCollaboratorEmail(passportId: string, requesterId: string, email: string) {
    const normalised = email?.trim().toLowerCase();
    if (!normalised) throw new BadRequestException('email is required');

    const passport = await this.prisma.passport.findUnique({ where: { id: passportId } });
    if (!passport) throw new ForbiddenException('Passport not found');
    if (passport.ownerId !== requesterId) {
      throw new ForbiddenException('Only the owner can add collaborators');
    }

    const owner = await this.prisma.user.findUnique({
      where: { id: requesterId },
      select: { email: true },
    });
    if (owner?.email?.toLowerCase() === normalised) {
      return { status: 'is-owner' as const };
    }

    const user = await this.prisma.user.findUnique({ where: { email: normalised } });
    if (user) {
      const existingCollaborator = await this.prisma.passportCollaborator.findUnique({
        where: { passportId_userId: { passportId, userId: user.id } },
      });
      if (existingCollaborator) {
        return { status: 'already-collaborator' as const };
      }
      // Deliberately no name/identity in this response beyond "an account
      // exists" - the owner typed this exact email themselves, so
      // confirming a match is fine, but this must never become a way to
      // learn who an email belongs to (privacy, 3 Oct 2026 - this used to
      // return firstName).
      return { status: 'found' as const };
    }

    const pendingInvite = await this.prisma.passportCollaboratorInvite.findUnique({
      where: { passportId_email: { passportId, email: normalised } },
    });
    if (pendingInvite?.status === 'pending') {
      return { status: 'already-invited' as const };
    }

    return { status: 'not-found' as const };
  }

  // Step 2b: the typed email has no account. Rather than a dead end, the
  // owner can invite them to join Umovingu - the role/access they choose
  // now is held on the invite and applied automatically the moment that
  // email completes signup (see AuthService.register ->
  // acceptPendingCollaboratorInvites), with no separate invite link/token
  // to click through.
  async inviteCollaborator(
    passportId: string,
    requesterId: string,
    email: string,
    opts?: {
      inviteeName?: string;
      role?: string;
      sectionKeys?: string[] | null;
      taskKeys?: Record<string, string[]> | null;
      historyAccess?: boolean;
      permission?: string;
      accessDuration?: string;
      expiresAt?: string;
    },
    requestOrigin?: string | null,
  ) {
    const normalised = email?.trim().toLowerCase();
    if (!normalised) throw new BadRequestException('email is required');

    const passport = await this.prisma.passport.findUnique({ where: { id: passportId } });
    if (!passport) throw new ForbiddenException('Passport not found');
    if (passport.ownerId !== requesterId) {
      throw new ForbiddenException('Only the owner can add collaborators');
    }

    const existingUser = await this.prisma.user.findUnique({ where: { email: normalised } });
    if (existingUser) {
      throw new BadRequestException('This email already has a Umovingu account - add them directly instead of inviting.');
    }

    const inviteeName = opts?.inviteeName?.trim() || null;

    const invite = await this.prisma.passportCollaboratorInvite.upsert({
      where: { passportId_email: { passportId, email: normalised } },
      create: {
        passportId,
        invitedByUserId: requesterId,
        email: normalised,
        inviteeName,
        role: opts?.role ?? null,
        sectionKeys: opts?.sectionKeys ?? undefined,
        taskKeys: opts?.taskKeys ?? undefined,
        ...(opts?.historyAccess !== undefined ? { historyAccess: opts.historyAccess } : {}),
        ...(opts?.permission !== undefined ? { permission: opts.permission } : {}),
        ...resolveAccessDuration(opts?.accessDuration, opts?.expiresAt),
      },
      update: {
        invitedByUserId: requesterId,
        // Keep the name from an earlier invite to the same email if this
        // retry/resend didn't supply one, rather than blanking it out.
        ...(inviteeName ? { inviteeName } : {}),
        role: opts?.role ?? null,
        sectionKeys: opts?.sectionKeys ?? undefined,
        taskKeys: opts?.taskKeys ?? undefined,
        ...(opts?.historyAccess !== undefined ? { historyAccess: opts.historyAccess } : {}),
        ...(opts?.permission !== undefined ? { permission: opts.permission } : {}),
        ...resolveAccessDuration(opts?.accessDuration, opts?.expiresAt),
        status: 'pending',
        acceptedAt: null,
      },
    });

    const [owner, property] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: requesterId },
        select: { firstName: true, lastName: true },
      }),
      passport.propertyId
        ? this.prisma.property.findUnique({
            where: { id: passport.propertyId },
            select: { addressLine1: true, postcode: true },
          })
        : Promise.resolve(null),
    ]);

    await this.sendJoinUmovinguInviteEmail({
      to: normalised,
      inviteeName: invite.inviteeName,
      ownerFirstName: owner?.firstName ?? null,
      ownerLastName: owner?.lastName ?? null,
      propertyAddressLine1: property?.addressLine1 ?? null,
      propertyPostcode: property?.postcode ?? null,
      requestOrigin,
    });

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.COLLABORATOR_INVITE_SENT,
      actorType: 'OWNER',
      actorId: requesterId,
      entityType: 'COLLABORATOR',
      entityId: invite.id,
      sectionId: null,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      afterRef: { email: normalised, role: opts?.role ?? null },
    });

    return { message: 'Invitation sent', invite: { id: invite.id, email: invite.email } };
  }

  // Called from AuthService.register right after an account is created
  // (or an OTP-only shell account is completed) - applies every pending
  // invite addressed to this email across all passports at once, in case
  // more than one owner invited the same person before they signed up.
  async acceptPendingCollaboratorInvites(userId: string, email: string) {
    const normalised = email.trim().toLowerCase();
    const invites = await this.prisma.passportCollaboratorInvite.findMany({
      where: { email: normalised, status: 'pending' },
    });
    if (!invites.length) return;

    for (const invite of invites) {
      try {
        const passport = await this.prisma.passport.findUnique({ where: { id: invite.passportId } });
        if (!passport || passport.ownerId === userId) {
          await this.prisma.passportCollaboratorInvite.update({
            where: { id: invite.id },
            data: { status: 'cancelled' },
          });
          continue;
        }

        await this.prisma.passportCollaborator.upsert({
          where: { passportId_userId: { passportId: invite.passportId, userId } },
          create: {
            passportId: invite.passportId,
            userId,
            role: invite.role,
            sectionKeys: invite.sectionKeys ?? undefined,
            taskKeys: invite.taskKeys ?? undefined,
            historyAccess: invite.historyAccess,
            permission: invite.permission,
            accessDuration: invite.accessDuration,
            expiresAt: invite.expiresAt,
          },
          update: {},
        });
        await this.prisma.passportCollaboratorInvite.update({
          where: { id: invite.id },
          data: { status: 'accepted', acceptedAt: new Date() },
        });

        const [owner, property, invitee] = await Promise.all([
          this.prisma.user.findUnique({
            where: { id: invite.invitedByUserId },
            select: { firstName: true, lastName: true },
          }),
          passport.propertyId
            ? this.prisma.property.findUnique({
                where: { id: passport.propertyId },
                select: { addressLine1: true, postcode: true },
              })
            : Promise.resolve(null),
          this.prisma.user.findUnique({ where: { id: userId }, select: { firstName: true } }),
        ]);
        await this.sendCollaboratorAddedEmail({
          to: normalised,
          inviteeFirstName: invitee?.firstName ?? null,
          ownerFirstName: owner?.firstName ?? null,
          ownerLastName: owner?.lastName ?? null,
          passportId: invite.passportId,
          propertyAddressLine1: property?.addressLine1 ?? null,
          propertyPostcode: property?.postcode ?? null,
        });
        void this.push.send(userId, {
          title: 'You were invited to a passport',
          body: 'Tap to open the passport you can now collaborate on.',
          data: { kind: 'collaborator_invite', passportId: invite.passportId },
        });
        await this.events.logEvent({
          passportId: invite.passportId,
          eventType: PassportEventType.COLLABORATOR_INVITED,
          actorType: 'OWNER',
          actorId: invite.invitedByUserId,
          entityType: 'COLLABORATOR',
          entityId: invite.id,
          sectionId: null,
          sourceType: 'OWNER_INPUT',
          visibilityClass: 'OWNER_ONLY',
          afterRef: { email: normalised, role: invite.role, viaInvite: true },
        });
      } catch (err) {
        console.error(`[collaborator invite] failed to accept invite ${invite.id}:`, err);
      }
    }
  }

  private async sendJoinUmovinguInviteEmail(params: {
    to: string;
    inviteeName?: string | null;
    ownerFirstName: string | null;
    ownerLastName: string | null;
    propertyAddressLine1: string | null;
    propertyPostcode: string | null;
    requestOrigin?: string | null;
  }) {
    if (!process.env.RESEND_API_KEY) return;
    const inviteeFirstName = params.inviteeName?.trim().split(/\s+/)[0] || null;
    const signupLink =
      `${this.frontendBaseUrl(params.requestOrigin)}/onboarding/signup?email=${encodeURIComponent(params.to)}&ref=collaborator-invite` +
      (params.inviteeName ? `&name=${encodeURIComponent(params.inviteeName)}` : '');
    const ownerName = escapeForEmail(
      [params.ownerFirstName, params.ownerLastName].filter(Boolean).join(' ') ||
        'A property owner on Umovingu',
    );
    const propertyLine = [params.propertyAddressLine1, params.propertyPostcode]
      .filter(Boolean)
      .join(', ');
    try {
      await this.resend.emails.send({
        from: this.EMAIL_FROM,
        to: params.to,
        subject: `${ownerName} wants to add you as a collaborator on Umovingu`,
        html: `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;max-width:520px;margin:0 auto;padding:32px 24px;background:#ffffff;">
  <h2 style="color:#1f2024;font-size:22px;margin:0 0 12px;">You've been invited to Umovingu</h2>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 16px;">Hi${inviteeFirstName ? ` ${escapeForEmail(inviteeFirstName)}` : ''},</p>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 20px;">
    <strong>${ownerName}</strong> would like to add you as a collaborator on the Property Passport
    ${propertyLine ? `for <strong>${propertyLine}</strong>` : 'for their property'} - so you can help
    complete it, see its documents, and follow its progress alongside them.
  </p>
  <p style="color:#4a4b52;font-size:15px;line-height:1.55;margin:0 0 20px;">
    You don't have a Umovingu account yet, so here's what happens next:
  </p>
  <ol style="color:#4a4b52;font-size:15px;line-height:1.7;margin:0 0 20px;padding-left:20px;">
    <li>Create your free account with this email address.</li>
    <li>Verify it with the one-time code we'll send you.</li>
    <li>You'll be added as a collaborator automatically - no extra steps.</li>
  </ol>
  <div style="text-align:center;margin:28px 0;">
    <a href="${signupLink}" style="display:inline-block;background:#00a19a;color:#fff;text-decoration:none;padding:14px 28px;border-radius:12px;font-weight:700;font-size:15px;">Create your account</a>
  </div>
  <p style="color:#8f9094;font-size:13px;line-height:1.5;margin:0;">If the button doesn't work, paste this link into your browser:<br/><span style="word-break:break-all;color:#00857f;">${signupLink}</span></p>
  <hr style="border:none;border-top:1px solid #e5e5ea;margin:24px 0;" />
  <p style="color:#b4b5b8;font-size:11px;text-align:center;margin:0;">You're receiving this because ${ownerName} invited you on Umovingu. If you weren't expecting this, you can safely ignore it.</p>
</div>`,
      });
    } catch (err) {
      console.warn(`[collaborator invite email] send failed for ${params.to}: ${(err as Error).message}`);
    }
  }

  // Add collaborator by email
  async addCollaborator(
    passportId: string,
    requesterId: string,
    email: string,
    opts?: {
      role?: string;
      sectionKeys?: string[] | null;
      taskKeys?: Record<string, string[]> | null;
      historyAccess?: boolean;
      permission?: string;
      accessDuration?: string;
      expiresAt?: string;
    },
    requestOrigin?: string | null,
  ) {
    // Verify requester is the owner
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
    });

    if (!passport) {
      throw new ForbiddenException('Passport not found');
    }

    if (passport.ownerId !== requesterId) {
      throw new ForbiddenException('Only the owner can add collaborators');
    }

    // Find user by email. Normalised the same way checkCollaboratorEmail/
    // inviteCollaborator already do - this one was the odd one out, doing a
    // raw lookup instead, so an email that differed only by case (or had
    // stray whitespace from the frontend's checkResult.email) silently
    // 404'd here instead of finding the account the owner had just been
    // shown as "found" one step earlier.
    const normalisedEmail = email?.trim().toLowerCase();
    const user = await this.prisma.user.findUnique({
      where: { email: normalisedEmail },
    });

    if (!user) {
      throw new ForbiddenException('User with this email not found');
    }

    // Check if user is already owner
    if (user.id === passport.ownerId) {
      throw new ForbiddenException('User is already the owner');
    }

    // Check if already a collaborator
    const existingCollaborator =
      await this.prisma.passportCollaborator.findUnique({
        where: {
          passportId_userId: {
            passportId,
            userId: user.id,
          },
        },
      });

    if (existingCollaborator) {
      throw new ForbiddenException('User is already a collaborator');
    }

    // Add collaborator
    const collaborator = await this.prisma.passportCollaborator.create({
      data: {
        passportId,
        userId: user.id,
        role: opts?.role ?? null,
        sectionKeys: opts?.sectionKeys ?? undefined,
        taskKeys: opts?.taskKeys ?? undefined,
        ...(opts?.historyAccess !== undefined ? { historyAccess: opts.historyAccess } : {}),
        ...(opts?.permission !== undefined ? { permission: opts.permission } : {}),
        ...resolveAccessDuration(opts?.accessDuration, opts?.expiresAt),
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
    });

    // Fire-and-forget so push latency never blocks the API response.
    // PushService no-ops if Firebase isn't configured, so this is safe
    // in dev / before the FCM credential lands in Secrets Manager.
    void this.push.send(user.id, {
      title: 'You were invited to a passport',
      body: 'Tap to open the passport you can now collaborate on.',
      data: { kind: 'collaborator_invite', passportId },
    });

    // Also notify by email so the invitee sees the invitation in
    // their inbox even if push is off / device isn't registered.
    // Fetch the owner + property once so the email can carry the
    // "who added you" + "which property" context.
    void (async () => {
      const [owner, property] = await Promise.all([
        this.prisma.user.findUnique({
          where: { id: requesterId },
          select: { firstName: true, lastName: true },
        }),
        passport.propertyId
          ? this.prisma.property.findUnique({
              where: { id: passport.propertyId },
              select: { addressLine1: true, postcode: true },
            })
          : Promise.resolve(null),
      ]);
      await this.sendCollaboratorAddedEmail({
        to: user.email,
        inviteeFirstName: user.firstName,
        ownerFirstName: owner?.firstName ?? null,
        ownerLastName: owner?.lastName ?? null,
        passportId,
        propertyAddressLine1: property?.addressLine1 ?? null,
        propertyPostcode: property?.postcode ?? null,
        requestOrigin,
      });
    })();

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.COLLABORATOR_INVITED,
      actorType: 'OWNER',
      actorId: requesterId,
      entityType: 'COLLABORATOR',
      entityId: collaborator.id,
      sectionId: null,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      afterRef: { email: user.email, role: opts?.role ?? null },
    });

    return {
      message: 'Collaborator added successfully',
      collaborator: {
        id: collaborator.id,
        userId: collaborator.userId,
        email: collaborator.user.email,
        firstName: collaborator.user.firstName,
        lastName: collaborator.user.lastName,
        createdAt: collaborator.createdAt,
        role: collaborator.role,
        permission: collaborator.permission,
        accessDuration: collaborator.accessDuration,
        expiresAt: collaborator.expiresAt,
      },
    };
  }

  // Update an existing collaborator's role/section-scope/history-access
  // (client History handoff, 2026-09-25 — "PATCH collaborators: named
  // invitations and access scopes; server creates events"). Owner only,
  // scoped to (collaboratorId, passportId) together for the same reason
  // removeCollaborator is (security review 2026-09-22, H5).
  async updateCollaboratorScope(
    passportId: string,
    requesterId: string,
    collaboratorId: string,
    opts: {
      role?: string | null;
      sectionKeys?: string[] | null;
      taskKeys?: Record<string, string[]> | null;
      historyAccess?: boolean;
      permission?: string;
      accessDuration?: string;
      expiresAt?: string;
    },
  ) {
    const passport = await this.prisma.passport.findUnique({ where: { id: passportId } });
    if (!passport) throw new ForbiddenException('Passport not found');
    if (passport.ownerId !== requesterId) {
      throw new ForbiddenException('Only the owner can change collaborator access');
    }
    const existing = await this.prisma.passportCollaborator.findFirst({
      where: { id: collaboratorId, passportId },
    });
    if (!existing) throw new NotFoundException('Collaborator not found on this passport');

    const updated = await this.prisma.passportCollaborator.update({
      where: { id: collaboratorId },
      data: {
        ...(opts.role !== undefined ? { role: opts.role } : {}),
        ...(opts.sectionKeys !== undefined ? { sectionKeys: opts.sectionKeys ?? undefined } : {}),
        ...(opts.taskKeys !== undefined ? { taskKeys: opts.taskKeys ?? undefined } : {}),
        ...(opts.historyAccess !== undefined ? { historyAccess: opts.historyAccess } : {}),
        ...(opts.permission !== undefined ? { permission: opts.permission } : {}),
        ...resolveAccessDuration(opts.accessDuration, opts.expiresAt),
      },
    });

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.COLLABORATOR_SCOPE_CHANGED,
      actorType: 'OWNER',
      actorId: requesterId,
      entityType: 'COLLABORATOR',
      entityId: collaboratorId,
      sectionId: null,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      beforeRef: {
        role: existing.role,
        sectionKeys: existing.sectionKeys,
        taskKeys: existing.taskKeys,
        historyAccess: existing.historyAccess,
        permission: existing.permission,
        accessDuration: existing.accessDuration,
        expiresAt: existing.expiresAt,
      },
      afterRef: {
        role: updated.role,
        sectionKeys: updated.sectionKeys,
        taskKeys: updated.taskKeys,
        historyAccess: updated.historyAccess,
        permission: updated.permission,
        accessDuration: updated.accessDuration,
        expiresAt: updated.expiresAt,
      },
    });

    return {
      id: updated.id,
      role: updated.role,
      sectionKeys: updated.sectionKeys,
      taskKeys: updated.taskKeys,
      historyAccess: updated.historyAccess,
      permission: updated.permission,
      accessDuration: updated.accessDuration,
      expiresAt: updated.expiresAt,
    };
  }

  // Get all collaborators for a passport
  async getCollaborators(passportId: string, userId: string) {
    // Verify user has access
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this passport');
    }

    const collaborators = await this.prisma.passportCollaborator.findMany({
      where: { passportId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            firstName: true,
            lastName: true,
          },
        },
      },
      orderBy: { createdAt: 'asc' },
    });

    return collaborators.map((c) => ({
      id: c.id,
      userId: c.userId,
      email: c.user.email,
      firstName: c.user.firstName,
      lastName: c.user.lastName,
      createdAt: c.createdAt,
      role: c.role,
      sectionKeys: c.sectionKeys,
      taskKeys: c.taskKeys,
      historyAccess: c.historyAccess,
      permission: c.permission,
      accessDuration: c.accessDuration,
      expiresAt: c.expiresAt,
    }));
  }

  // Delete passport (owner only)
  async deletePassport(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('Only the owner can delete this passport');
    }
    await this.prisma.passport.delete({ where: { id: passportId } });
    return { message: 'Passport deleted successfully' };
  }

  // ── Resume tracking ─────────────────────────────────────────────────
  // Records the most recently visited task on the passport so the
  // "Pick up where you left off" CTA can route the user back. Owner or
  // any collaborator may update it; we simply require they have access.
  async setLastVisited(passportId: string, userId: string, taskId: string) {
    if (!taskId) throw new BadRequestException('taskId is required');

    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { id: true, ownerId: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');

    if (passport.ownerId !== userId) {
      const collab = await this.prisma.passportCollaborator.findFirst({
        where: { passportId, userId },
        select: { id: true },
      });
      if (!collab) throw new ForbiddenException('No access to this passport');
    }

    await (this.prisma.passport as any).update({
      where: { id: passportId },
      data: {
        lastVisitedTaskId: taskId,
        lastVisitedAt: new Date(),
      },
    });
    return { ok: true };
  }

  // Resolves where to send the user next:
  //  1. If the recorded last-visited task is still incomplete → that task.
  //  2. If complete → the next incomplete task in the same section.
  //  3. If the section is finished → the first incomplete task in any
  //     remaining section (in section order).
  //  4. If everything is complete → null.
  async getResumeTarget(passportId: string, userId: string) {
    const passport = await (this.prisma.passport as any).findUnique({
      where: { id: passportId },
      select: { id: true, ownerId: true, lastVisitedTaskId: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId !== userId) {
      const collab = await this.prisma.passportCollaborator.findFirst({
        where: { passportId, userId },
        select: { id: true },
      });
      if (!collab) throw new ForbiddenException('No access to this passport');
    }

    const sections = await this.prisma.passportSection.findMany({
      where: { passportId },
      orderBy: { order: 'asc' },
      include: {
        tasks: {
          orderBy: { order: 'asc' },
          select: { id: true, status: true, passportSectionId: true },
        },
      },
    });

    if (!sections.length) return { target: null };

    const isIncomplete = (t: { status: string }) => t.status !== 'COMPLETED';

    const findTaskWithSection = (taskId: string) => {
      for (const s of sections) {
        const t = s.tasks.find((x) => x.id === taskId);
        if (t) return { section: s, task: t };
      }
      return null;
    };

    const lastTaskId = (passport as any).lastVisitedTaskId as string | null;

    // 1. Recorded task still incomplete?
    if (lastTaskId) {
      const found = findTaskWithSection(lastTaskId);
      if (found && isIncomplete(found.task)) {
        return {
          target: {
            sectionId: found.section.id,
            taskId: found.task.id,
            reason: 'last-visited',
          },
        };
      }
      // 2. Same section, next incomplete task
      if (found) {
        const next = found.section.tasks.find(isIncomplete);
        if (next) {
          return {
            target: {
              sectionId: found.section.id,
              taskId: next.id,
              reason: 'next-in-section',
            },
          };
        }
      }
    }

    // 3. First incomplete task across all remaining sections
    for (const s of sections) {
      const next = s.tasks.find(isIncomplete);
      if (next) {
        return {
          target: {
            sectionId: s.id,
            taskId: next.id,
            reason: lastTaskId ? 'next-section' : 'first-task',
          },
        };
      }
    }

    // 4. Everything complete
    return { target: null };
  }

  // Grant buyer access to a passport — gated on KYC verification +
  // a successful Stripe payment for this (user, passport) pair.
  //
  // Until DF4 Finding #1 was closed, this endpoint upserted access
  // unconditionally — any authenticated user could POST and get a free
  // unlock. The check is now belt-and-braces:
  //   1. Owner of the passport? Pass through (no KYC/payment needed —
  //      they already own it).
  //   2. Already has buyer access? Idempotent return (refreshes / shouldn't
  //      double-charge if Stripe replays a webhook).
  //   3. KYC check (Persona). Buyer-side trust signal — a paying buyer
  //      gets unlocked seller/landlord PII (address, photos, documents);
  //      we want a real identity attached to that access. Thrown BEFORE
  //      the payment check so we don't charge users we can't unlock.
  //   4. PaymentService.hasSuccessfulPayment() consults the DB; if no
  //      succeeded row, falls through to a synchronous Stripe API check
  //      so a slow webhook doesn't block a paying user. Throws 403 if
  //      still no successful payment is found.
  /**
   * Owner (or collaborator) shares this passport with a specific buyer.
   * Opens or reuses a passport_match conversation between them and
   * posts a share_passport system card the buyer can act on.
   *
   * Critically: this does NOT grant BuyerPassportAccess. The card just
   * prompts the buyer to unlock via the existing paid flow
   * (POST /passport/:id/buyer-unlock) or, if they already have access,
   * renders as a direct link into the passport. The paid gate is
   * preserved end-to-end — sharing a passport is a marketing nudge,
   * not a bypass.
   */
  async sharePassportWithBuyer(
    passportId: string,
    fromUserId: string,
    toUserId: string,
    note?: string,
  ) {
    if (fromUserId === toUserId) {
      throw new BadRequestException(
        'You cannot share this passport with yourself.',
      );
    }
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        property: {
          select: { addressLine1: true, postcode: true },
        },
        collaborators: { select: { userId: true } },
      },
    });
    if (!passport) throw new NotFoundException('Passport not found');

    const isOwner = passport.ownerId === fromUserId;
    const isCollaborator = passport.collaborators.some(
      (c) => c.userId === fromUserId,
    );
    if (!isOwner && !isCollaborator) {
      throw new ForbiddenException(
        'Only the passport owner or a collaborator can share it.',
      );
    }

    // Does the recipient already have paid access? If yes the card
    // renders as a direct "View passport" quick-link; if no, it
    // renders as a "Preview + unlock" prompt. Storing this on the
    // payload lets the frontend decide without a second round-trip.
    const existingAccess = await this.prisma.buyerPassportAccess.findUnique({
      where: { passportId_userId: { passportId, userId: toUserId } },
    });
    const hasAccess = !!existingAccess;

    const conversation = await this.conversations.findOrCreate({
      context: 'passport_match',
      contextId: passportId,
      participants: [
        { userId: fromUserId, role: isOwner ? 'owner' : 'collaborator' },
        { userId: toUserId, role: 'buyer' },
      ],
    });

    const senderNameRow = await this.prisma.user.findUnique({
      where: { id: fromUserId },
      select: { firstName: true, lastName: true },
    });
    const senderName = escapeForEmail(
      [senderNameRow?.firstName, senderNameRow?.lastName]
        .filter(Boolean)
        .join(' ') || 'The owner',
    );

    const address = passport.property?.addressLine1 ?? passport.addressLine1;

    await this.conversations.sendMessage({
      conversationId: conversation.id,
      senderId: fromUserId,
      body:
        note?.trim() ||
        (hasAccess
          ? `${senderName} shared this passport with you.`
          : `${senderName} shared this passport. Unlock full access to view every section.`),
      kind: 'share_passport',
      payload: {
        passportId,
        propertyId: passport.propertyId,
        propertyAddress: address,
        postcode: passport.property?.postcode ?? passport.postcode,
        hasAccess,
      },
      skipNotification: true,
    });

    await this.notifications.sendNotification({
      userId: toUserId,
      type: 'passport_shared',
      title: `${senderName} shared a Property Passport with you`,
      body: address ?? 'Open to view or unlock full access.',
      actionUrl: `/inbox/${conversation.id}`,
      entityType: 'passport',
      entityId: passportId,
      data: {
        conversationId: conversation.id,
        passportId,
      },
      email: {
        subject: `${senderName} shared a Property Passport with you`,
        html: `<p>${senderName} shared the passport for <strong>${
          address ?? 'a property'
        }</strong> with you.</p><p>Open UMovingU to ${
          hasAccess ? 'view it directly' : 'preview and unlock full access'
        }.</p>`,
      },
    });

    return { conversationId: conversation.id, hasAccess };
  }

  async createBuyerAccess(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { id: true, ownerId: true, status: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');

    if (passport.ownerId === userId) {
      return { passportId };
    }

    // Mirrors payment.service.ts's createPassportPaymentIntent check -
    // also needed here in case the owner unpublished between the buyer's
    // payment and this unlock call (security review, 13 Oct 2026).
    if (passport.status !== 'PUBLISHED') {
      throw new ForbiddenException('This passport is not yet published for buyers');
    }

    const existing = await this.prisma.buyerPassportAccess.findUnique({
      where: { passportId_userId: { passportId, userId } },
    });
    if (existing) {
      return { passportId };
    }

    // KYC must come BEFORE payment — never take money from a user we
    // can't immediately unlock. The user's row is fetched once and
    // re-used so we don't double-query Prisma for the same record.
    const buyerUser = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, kycStatus: true },
    });
    if (!buyerUser) throw new NotFoundException('User not found');
    assertKycVerified(buyerUser);

    const paid = await this.payments.hasSuccessfulPayment(userId, passportId);
    if (!paid) {
      // Returning 402 Payment Required is the explicit status for "your
      // request can't be served until you pay". Nest maps the message
      // string into the body so the frontend can render a useful copy.
      throw new ForbiddenException(
        'Payment required - call POST /payment/create-intent first and complete the Stripe charge.',
      );
    }

    await this.prisma.buyerPassportAccess.create({
      data: { passportId, userId },
    });

    // Notify the owner that a buyer just unlocked their passport —
    // a high-signal event that justifies a push interruption. Errors
    // are swallowed by PushService.send so this can't fail the
    // unlock that the buyer just paid for.
    void this.push.send(passport.ownerId, {
      title: 'A buyer unlocked your passport',
      body: 'Someone just paid to access your property passport.',
      data: { kind: 'buyer_unlocked', passportId },
    });

    return { passportId };
  }

  // Get full passport data in buyer-friendly read-only format
  async getBuyerView(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        property: true,
        owner: { select: { id: true, firstName: true, lastName: true, email: true } },
        collaborators: { where: { userId } },
        buyerAccesses: { where: { userId } },
        // Filtered to skipped: false - this is the dedicated buyer-facing
        // read, previously unfiltered (getPassport's own client-side-only
        // filtering never covered this method), so a buyer could see
        // tenure-inapplicable sections/questions getPassport already hid
        // from the owner. See the matching comment on getPassport above.
        sections: {
          where: { skipped: false },
          orderBy: { order: 'asc' },
          include: {
            tasks: {
              orderBy: { order: 'asc' },
              include: {
                passportQuestions: {
                  where: { skipped: false },
                  include: {
                    questionTemplate: true,
                    answer: true,
                  },
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
        },
      },
    });

    if (!passport) throw new NotFoundException('Passport not found');

    const isOwner = passport.ownerId === userId;
    const isCollaborator = passport.collaborators.length > 0;
    const hasBuyerAccess = passport.buyerAccesses.length > 0;

    if (!isOwner && !isCollaborator && !hasBuyerAccess) {
      throw new ForbiddenException('You do not have access to this passport');
    }

    // Fetch section templates to get helpContent / helpVideoUrl per section
    const sectionKeys = passport.sections.map((s) => s.key);
    const sectionTemplates = await this.prisma.sectionTemplate.findMany({
      where: { key: { in: sectionKeys } },
      select: { key: true, helpContent: true, helpVideoUrl: true },
    });
    const sectionTemplateMap = new Map(
      sectionTemplates.map((st) => [st.key, st]),
    );

    const propertyTenure = (passport.property as any)?.tenure ?? null;
    const isLeasehold = this.isLeaseholdTenure(propertyTenure);

    // Filter out leasehold section for non-leasehold properties, and any
    // section the owner has marked PRIVATE (Vault) — that's meant to stay
    // owner-only even after publish/unlock; a buyer who paid for
    // buyer-unlock must not see it (security review 2026-09-22, H4).
    const visibleSections = passport.sections.filter(
      (s) => (s.key !== 'leasehold' || isLeasehold) && s.visibility !== 'PRIVATE',
    );

    await this.filterAnswerFileUrls(
      { sections: visibleSections },
      isOwner
        ? { kind: 'owner' }
        : isCollaborator
          ? { kind: 'collaborator', userId }
          : { kind: 'buyer', publicVisibility: passport.publicVisibility },
    );

    const owner = (passport as any).owner;
    const ownerName = [owner?.firstName, owner?.lastName].filter(Boolean).join(' ') || owner?.email || '';

    return {
      passport: {
        id: passport.id,
        addressLine1: passport.addressLine1,
        postcode: passport.postcode,
        ownerName,
        // Flag surfaced to the frontend so the buyer-passport page
        // can offer an owner-only "Switch to Seller view" toggle
        // (owners occasionally land on this route via a share link
        // or historical navigation and can't otherwise flip back
        // to their editable seller passport). Also drives whether
        // buyer-specific CTAs like "Save to Profile" / "Ask the
        // seller" render — the owner shouldn't be asking themself.
        isOwner,
      },
      property: { ...(passport.property as any), isLeasehold },
      sections: visibleSections.map((s) => {
        const template = sectionTemplateMap.get(s.key);
        return {
          id: s.id,
          key: s.key,
          title: s.title,
          subtitle: s.subtitle,
          description: s.description,
          imageKey: s.imageKey,
          order: s.order,
          helpContent: template?.helpContent ?? null,
          helpVideoUrl: template?.helpVideoUrl ?? null,
          tasks: s.tasks.map((t) => ({
            id: t.id,
            key: t.key,
            title: t.title,
            description: t.description,
            order: t.order,
            questions: t.passportQuestions.map((q) => ({
              id: q.id,
              type: q.questionTemplate.type,
              question: q.questionTemplate.title,
              description: q.questionTemplate.description,
              parts: q.questionTemplate.parts,
              options: q.questionTemplate.options,
              fields: q.questionTemplate.fields,
              helpContent: q.questionTemplate.helpContent,
              helpVideoUrl: q.questionTemplate.helpVideoUrl,
              answer: q.answer
                ? {
                    answerText: q.answer.answerText,
                    answerJson: q.answer.answerJson,
                    fileUrl: q.answer.fileUrl,
                    createdAt: q.answer.createdAt,
                  }
                : null,
            })),
          })),
        };
      }),
    };
  }

  // Remove collaborator
  async removeCollaborator(
    passportId: string,
    requesterId: string,
    collaboratorId: string,
  ) {
    // Verify requester is the owner
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        property: { select: { addressLine1: true, postcode: true } },
      },
    });

    if (!passport) {
      throw new ForbiddenException('Passport not found');
    }

    if (passport.ownerId !== requesterId) {
      throw new ForbiddenException('Only the owner can remove collaborators');
    }

    // Fetch the collaborator's user info BEFORE deletion so we can
    // still notify them by email afterwards. Without this we'd have
    // to keep the row around to know where to write.
    //
    // Scoped to passportId as well as id: PassportCollaborator.id is a
    // global primary key, not scoped per-passport, so looking it up by
    // id alone let an owner of ANY passport delete a collaborator row on
    // a DIFFERENT passport they have no relationship with, as long as
    // they could guess/obtain its UUID (security review 2026-09-22, H5).
    const collaborator = await this.prisma.passportCollaborator.findFirst({
      where: { id: collaboratorId, passportId },
      include: {
        user: {
          select: { email: true, firstName: true },
        },
      },
    });
    if (!collaborator) {
      throw new NotFoundException('Collaborator not found on this passport');
    }

    // Delete collaborator — scoped the same way so the delete can never
    // hit a row belonging to a different passport even if a composite
    // unique lookup above weren't available.
    await this.prisma.passportCollaborator.deleteMany({
      where: { id: collaboratorId, passportId },
    });

    // Notify the (now-former) collaborator by email so they aren't
    // surprised when they lose access. Fire-and-forget so email
    // latency doesn't hold the API response.
    if (collaborator?.user?.email) {
      void (async () => {
        const owner = await this.prisma.user.findUnique({
          where: { id: requesterId },
          select: { firstName: true, lastName: true },
        });
        await this.sendCollaboratorRemovedEmail({
          to: collaborator.user.email,
          inviteeFirstName: collaborator.user.firstName,
          ownerFirstName: owner?.firstName ?? null,
          ownerLastName: owner?.lastName ?? null,
          propertyAddressLine1: passport.property?.addressLine1 ?? null,
          propertyPostcode: passport.property?.postcode ?? null,
        });
      })();
    }

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.COLLABORATOR_REMOVED,
      actorType: 'OWNER',
      actorId: requesterId,
      entityType: 'COLLABORATOR',
      entityId: collaboratorId,
      sectionId: null,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      beforeRef: { email: collaborator.user?.email ?? null },
    });

    return {
      message: 'Collaborator removed successfully',
    };
  }

  async getReadiness(
    passportId: string,
    userId: string,
  ): Promise<PassportReadinessResult> {
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this passport');
    }
    return this.computeReadiness(passportId);
  }

  /**
   * Publish-readiness for a SELLER passport — separate from
   * computePassportCompletion()'s flat task-count ratio. Walks every
   * question's QuestionTemplate.readiness (populated by
   * src/scripts/import-passport-readiness.ts from the client's classified
   * spreadsheet) plus two system-fact checks sourced from data we already
   * hold rather than asked as seller questions. LANDLORD passports (and any
   * SELLER section not yet classified) simply have no `readiness` data on
   * their templates, so computePassportReadiness finds zero blockers and
   * canPublish comes back true — the gate only bites where classification
   * data actually exists.
   */
  private async computeReadiness(
    passportId: string,
  ): Promise<PassportReadinessResult> {
    return loadAndComputePassportReadiness(this.prisma, passportId);
  }

  async publishPassport(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    if (passport.ownerId !== userId)
      throw new ForbiddenException('Only the owner can publish this passport');
    if (passport.status === 'PUBLISHED') {
      // Already published — retried/duplicate call, harmless no-op.
      return { id: passport.id, status: passport.status };
    }
    if (passport.status !== 'IN_PROGRESS') {
      throw new ForbiddenException(
        'This passport must be activated (payment, KYC, and ownership verification complete) before it can be published.',
      );
    }

    const readiness = await this.computeReadiness(passportId);
    if (!readiness.canPublish) {
      throw new ForbiddenException({
        message:
          'This passport is not ready to publish yet - some required disclosures are still missing.',
        readiness,
      });
    }

    const updated = await this.prisma.passport.update({
      where: { id: passportId },
      data: { status: 'PUBLISHED' as any },
      select: { id: true, status: true },
    });
    await this.logActivity(passportId, {
      type: 'PUBLISHED',
      title: 'Passport published - live to buyers',
      actor: 'You',
      icon: '🚀',
    });
    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.PASSPORT_PUBLISHED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'PASSPORT',
      entityId: passportId,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      afterRef: { status: 'PUBLISHED' },
    });
    return updated;
  }

  async unpublishPassport(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    if (passport.ownerId !== userId)
      throw new ForbiddenException(
        'Only the owner can unpublish this passport',
      );

    const updated = await this.prisma.passport.update({
      where: { id: passportId },
      data: { status: 'IN_PROGRESS' as any },
      select: { id: true, status: true },
    });
    await this.logActivity(passportId, {
      type: 'UNPUBLISHED',
      title: 'Passport unpublished - back to private',
      actor: 'You',
      icon: '🔒',
    });
    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.PASSPORT_UNPUBLISHED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'PASSPORT',
      entityId: passportId,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      beforeRef: { status: 'PUBLISHED' },
      afterRef: { status: 'IN_PROGRESS' },
    });
    return updated;
  }

  // ── Content-projection visibility ("Manage visibility") ────────────────
  // Standalone Private/Public switch for apps with no buyer-marketplace
  // concept (umu-website-integration) — see the `publicVisibility` field
  // comment on the Passport model for why this is deliberately independent
  // of publishPassport/unpublishPassport's `status` above. No readiness/KYC
  // gating: those preconditions belong to the marketplace listing, not to
  // a plain private/public content toggle (client History handoff,
  // 2026-09-25, section 7).
  async getPublicVisibility(passportId: string, userId: string) {
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess) {
      throw new ForbiddenException('You do not have access to this passport');
    }
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { id: true, publicVisibility: true, publicVisibilitySetAt: true },
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    return passport;
  }

  async setPublicVisibility(passportId: string, userId: string, isPublic: boolean) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('Only the owner can change passport visibility');
    }
    if (passport.publicVisibility === isPublic) {
      // Already in the requested state — retried/duplicate call, harmless no-op.
      return {
        id: passport.id,
        publicVisibility: passport.publicVisibility,
        publicVisibilitySetAt: passport.publicVisibilitySetAt,
      };
    }

    const now = new Date();
    const updated = await this.prisma.passport.update({
      where: { id: passportId },
      data: { publicVisibility: isPublic, publicVisibilitySetAt: now },
      select: { id: true, publicVisibility: true, publicVisibilitySetAt: true },
    });
    await this.logActivity(passportId, {
      type: isPublic ? 'PUBLISHED' : 'UNPUBLISHED',
      title: isPublic
        ? 'Passport visibility set to public'
        : 'Passport visibility set to private',
      actor: 'You',
      icon: isPublic ? '🚀' : '🔒',
    });
    await this.events.logEvent({
      passportId,
      eventType: isPublic
        ? PassportEventType.PASSPORT_PUBLISHED
        : PassportEventType.PASSPORT_UNPUBLISHED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'PASSPORT',
      entityId: passportId,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      beforeRef: { publicVisibility: passport.publicVisibility },
      afterRef: { publicVisibility: isPublic },
    });
    return updated;
  }

  // ── Timeline / activity ledger ─────────────────────────────────────────
  // This used to generate a random "0x…" chip styled to look like a
  // blockchain/cryptographic stamp, purely for visual effect - removed
  // (UMU_278 handoff, 2 Oct 2026: "Do not label this immutable, block-
  // stamped or verified merely because an event has a timestamp"). A
  // random hex string proves nothing and nothing here reads it back for
  // real tamper-evidence, so manufacturing one to look authoritative was
  // actively misleading. This ledger is an honest "recorded activity" log
  // (a created-at timestamp on an app-writable row), not a verified or
  // immutable one - say so if this ever needs UI copy, don't imply more.

  /** Internal helper: write an event to the timeline. */
  async logActivity(
    passportId: string,
    entry: {
      type: string;
      title: string;
      actor: string;
      icon?: string;
      metadata?: any;
    },
  ): Promise<void> {
    try {
      await this.prisma.passportActivity.create({
        data: {
          passportId,
          type: entry.type,
          title: entry.title,
          actor: entry.actor,
          icon: entry.icon ?? null,
          metadata: entry.metadata ?? undefined,
        },
      });
    } catch {
      // Best-effort — never block the parent action on a logging failure.
    }
  }

  async getPassportTimeline(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: { collaborators: { where: { userId }, select: { id: true } } },
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    const isOwner = passport.ownerId === userId;
    const isCollab = (passport as any).collaborators?.length > 0;
    const isPublished = (passport.status as any) === 'PUBLISHED';
    if (!isOwner && !isCollab && !isPublished) {
      throw new ForbiddenException('Not authorised to view this timeline');
    }

    let events = await this.prisma.passportActivity.findMany({
      where: { passportId },
      orderBy: { createdAt: 'desc' },
    });

    // Seed an "issued" event the first time we read the timeline so a brand-new
    // passport doesn't show an empty ledger.
    if (events.length === 0) {
      await this.logActivity(passportId, {
        type: 'ISSUED',
        title: 'Property Passport issued',
        actor: 'UmovingU',
        icon: '📕',
      });
      events = await this.prisma.passportActivity.findMany({
        where: { passportId },
        orderBy: { createdAt: 'desc' },
      });
    }

    // Stage tracker (prototype's "Where this sale is" stepper).
    const STAGES = [
      'Issued',
      'Matched',
      'Published',
      'Offer',
      'Exchange',
      'Complete',
    ];
    let stageIdx = 0;
    if (events.some((e) => e.type === 'ISSUED')) stageIdx = Math.max(stageIdx, 0);
    if (events.some((e) => e.type === 'MATCHED')) stageIdx = Math.max(stageIdx, 1);
    if (isPublished || events.some((e) => e.type === 'PUBLISHED')) {
      stageIdx = Math.max(stageIdx, 2);
    }
    if (events.some((e) => e.type === 'OFFER')) stageIdx = Math.max(stageIdx, 3);
    if (events.some((e) => e.type === 'EXCHANGE')) stageIdx = Math.max(stageIdx, 4);
    if (events.some((e) => e.type === 'COMPLETE')) stageIdx = Math.max(stageIdx, 5);

    return {
      stages: STAGES,
      stageIdx,
      events: events.map((e) => ({
        id: e.id,
        type: e.type,
        title: e.title,
        actor: e.actor,
        icon: e.icon,
        createdAt: e.createdAt,
      })),
    };
  }

  // ── Vault (section visibility) ─────────────────────────────────────────
  async getPassportVault(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        collaborators: { where: { userId }, select: { id: true, sectionKeys: true } },
        sections: {
          where: { skipped: false },
          orderBy: { order: 'asc' },
          select: {
            id: true,
            key: true,
            title: true,
            imageKey: true,
            status: true,
            visibility: true,
          },
        },
      } as any,
    });
    if (!passport) throw new ForbiddenException('Passport not found');
    const isOwner = passport.ownerId === userId;
    const collaboratorRow = (passport as any).collaborators?.[0];
    if (!isOwner && !collaboratorRow) {
      throw new ForbiddenException('Not authorised to view this vault');
    }
    const allowedSectionKeys =
      !isOwner && collaboratorRow?.sectionKeys ? new Set(collaboratorRow.sectionKeys as string[]) : null;
    const sections = allowedSectionKeys
      ? (passport as any).sections.filter((s: any) => allowedSectionKeys.has(s.key))
      : (passport as any).sections;
    return { sections };
  }

  async setSectionVisibility(
    sectionId: string,
    userId: string,
    visibility: 'PUBLIC' | 'PRIVATE',
  ) {
    if (visibility !== 'PUBLIC' && visibility !== 'PRIVATE') {
      throw new ForbiddenException('Invalid visibility value');
    }
    const section = await this.prisma.passportSection.findUnique({
      where: { id: sectionId },
      include: {
        passport: {
          select: {
            id: true,
            ownerId: true,
            collaborators: { where: { userId }, select: { id: true } },
          },
        },
      } as any,
    });
    if (!section) throw new ForbiddenException('Section not found');
    const p: any = (section as any).passport;
    const isOwner = p?.ownerId === userId;
    const isCollab = p?.collaborators?.length > 0;
    if (!isOwner && !isCollab) {
      throw new ForbiddenException('Not authorised to change visibility');
    }
    const updated = await this.prisma.passportSection.update({
      where: { id: sectionId },
      data: { visibility: visibility as any },
      select: { id: true, key: true, title: true, visibility: true },
    });
    await this.logActivity(p.id, {
      type: visibility === 'PRIVATE' ? 'SECTION_PRIVATE' : 'SECTION_PUBLIC',
      title:
        visibility === 'PRIVATE'
          ? `${updated.title} set to Private - kept out of the published Passport`
          : `${updated.title} set to Public - will publish with the Passport`,
      actor: 'You',
      icon: visibility === 'PRIVATE' ? '🔒' : '🌐',
      metadata: { sectionKey: updated.key },
    });
    await this.events.logEvent({
      passportId: p.id,
      eventType: PassportEventType.SECTION_VISIBILITY_CHANGED,
      actorType: isOwner ? 'OWNER' : 'COLLABORATOR',
      actorId: userId,
      entityType: 'SECTION',
      entityId: sectionId,
      sectionId: updated.key,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      afterRef: { visibility },
    });
    return updated;
  }

  // ── Property Images ──────────────────────────────────────────────────────

  async updatePropertyImages(
    passportId: string,
    userId: string,
    images: string[],
  ) {
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess)
      throw new ForbiddenException('You do not have access to this passport');

    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { propertyId: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (!passport.propertyId)
      throw new BadRequestException('This passport has no linked property');

    // Canonicalize before persisting — the editor round-trips whatever
    // GET returned (now signed, see getPropertyImages below), so without
    // this an expiring signed URL would get saved straight into the
    // database (security retest finding S9).
    const canonicalImages = images.map((img) => this.files.canonicalizePublicUrl(img));

    await this.prisma.property.update({
      where: { id: passport.propertyId },
      data: { images: canonicalImages },
    });

    return { images: canonicalImages };
  }

  async getPropertyImages(passportId: string, userId: string) {
    const hasAccess = await this.checkUserAccess(passportId, userId);
    if (!hasAccess)
      throw new ForbiddenException('You do not have access to this passport');

    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { propertyId: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (!passport.propertyId) return { images: [] };

    const property = await this.prisma.property.findUnique({
      where: { id: passport.propertyId },
      select: { images: true },
    });

    const images = (property?.images as string[]) ?? [];
    return { images: images.map((img) => this.files.signPublicUrlIfApplicable(img) ?? img) };
  }

  // ── Comparables ─────────────────────────────────────────────────────────

  async getComparables(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: { buyerAccesses: { where: { userId } }, collaborators: { where: { userId } } },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    const isOwner = passport.ownerId === userId;
    if (!isOwner && !passport.collaborators.length && !passport.buyerAccesses.length) {
      throw new ForbiddenException('Access denied');
    }

    const postcode = passport.postcode.replace(/\s+/g, '').toUpperCase();
    // Match on postcode sector (e.g. "TW181" from "TW18 1AB") for nearby results
    const sector = postcode.slice(0, -2);

    const rows = await this.prisma.pricePaidTransaction.findMany({
      where: {
        postcode: { startsWith: sector },
      },
      orderBy: { transactionDate: 'desc' },
      take: 6,
      select: {
        price: true,
        transactionDate: true,
        postcode: true,
        propertyType: true,
        paon: true,
        street: true,
        town: true,
        tenure: true,
      },
    });

    const typeMap: Record<string, string> = {
      D: 'Detached', S: 'Semi-detached', T: 'Terraced', F: 'Flat/Maisonette', O: 'Other',
    };
    const tenureMap: Record<string, string> = { F: 'Freehold', L: 'Leasehold', U: 'Unknown' };

    return rows.map((r) => ({
      price: r.price,
      date: r.transactionDate,
      postcode: r.postcode,
      address: [r.paon, r.street, r.town].filter(Boolean).join(', '),
      propertyType: typeMap[r.propertyType ?? ''] ?? r.propertyType ?? 'Property',
      tenure: tenureMap[r.tenure ?? ''] ?? r.tenure ?? null,
    }));
  }

  // ── Share Link ───────────────────────────────────────────────────────────

  async createShareLink(
    passportId: string,
    userId: string,
    scope: 'buyer' | 'tenant' = 'buyer',
    documentIds?: string[],
    requestOrigin?: string | null,
    durationHours?: ShareLinkDurationHours,
    recipientEmail?: string,
  ) {
    const passport = await this.prisma.passport.findUnique({ where: { id: passportId } });
    if (!passport) throw new NotFoundException('Passport not found');
    // Owner-only — a collaborator or an unlocked buyer used to be able
    // to mint a share link for a passport they don't own too, handing
    // out read access to the whole document set at their own
    // discretion rather than the owner's (security/launch review
    // finding #16, 2026-11-14).
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('Only the passport owner can create a share link');
    }

    // Tenant scope only makes sense for landlord passports.
    if (scope === 'tenant' && passport.type !== 'LANDLORD') {
      throw new BadRequestException(
        'Tenant share is only available on landlord passports.',
      );
    }

    // Closed menu of lifetimes (finding #16) — the DTO's @IsIn already
    // rejects anything outside SHARE_LINK_DURATION_HOURS at the HTTP
    // boundary; this fallback only matters for other, non-HTTP callers
    // of the service.
    const hours = SHARE_LINK_DURATION_HOURS.includes(durationHours as any)
      ? (durationHours as ShareLinkDurationHours)
      : 3;

    const token = require('crypto').randomUUID() as string;
    const expiresAt = new Date(Date.now() + hours * 60 * 60 * 1000);

    const link = await this.prisma.sharedPassportLink.create({
      data: { passportId, token, expiresAt, scope, recipientEmail: recipientEmail ?? null },
    });

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.SHARE_LINK_CREATED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'ACCESS_GRANT',
      entityId: link.id,
      sectionId: null,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      metadata: { scope, expiresAt, recipientEmail: recipientEmail ?? null },
    });

    // documentIds - the owner's confirmed selection from the "Review your
    // Passport" screen (a subset of their currently ELIGIBLE/PUBLISHED
    // documents). Snapshotted onto this specific link so a later change to
    // a document's access level never silently alters what this recipient
    // already received. Omitted entirely (undefined) falls back to every
    // currently-PUBLISHED document at read time in getSharedPassport - see
    // its own comment - which also covers links created before this
    // feature existed.
    if (documentIds?.length) {
      const [answers, userDocs] = await Promise.all([
        this.prisma.questionAnswer.findMany({
          where: {
            id: { in: documentIds },
            accessLevel: { in: ['ELIGIBLE', 'PUBLISHED'] },
            passportQuestion: {
              passportSectionTask: { passportSection: { passportId } },
            },
          },
          select: { id: true },
        }),
        this.prisma.userDocument.findMany({
          where: { id: { in: documentIds }, userId, accessLevel: { in: ['ELIGIBLE', 'PUBLISHED'] } },
          select: { id: true },
        }),
      ]);
      const manifestRows = [
        ...answers.map((a) => ({ sharedPassportLinkId: link.id, questionAnswerId: a.id })),
        ...userDocs.map((d) => ({ sharedPassportLinkId: link.id, userDocumentId: d.id })),
      ];
      if (manifestRows.length) {
        await this.prisma.shareManifestDocument.createMany({ data: manifestRows });
      }
    }

    const baseUrl = resolveFrontendBaseUrl(requestOrigin);
    const url =
      scope === 'tenant'
        ? `${baseUrl}/shared-tenant/${token}`
        : `${baseUrl}/shared/${token}`;
    return { token, url, expiresAt, scope };
  }

  // Owner-only revoke (security retest finding P3 — no way to cut off a
  // share link before its natural expiry existed previously). Marks the
  // row revoked rather than deleting it, so it stays in the audit trail.
  async revokeShareLink(passportId: string, userId: string, token: string) {
    const link = await this.prisma.sharedPassportLink.findUnique({ where: { token } });
    if (!link || link.passportId !== passportId) {
      throw new NotFoundException('Share link not found');
    }
    const passport = await this.prisma.passport.findUnique({ where: { id: passportId } });
    if (!passport || passport.ownerId !== userId) {
      throw new ForbiddenException('Only the passport owner can revoke a share link');
    }
    if (link.revokedAt) return { message: 'Share link already revoked' };

    await this.prisma.sharedPassportLink.update({
      where: { token },
      data: { revokedAt: new Date() },
    });

    await this.events.logEvent({
      passportId,
      eventType: PassportEventType.SHARE_LINK_REVOKED,
      actorType: 'OWNER',
      actorId: userId,
      entityType: 'ACCESS_GRANT',
      entityId: link.id,
      sectionId: null,
      sourceType: 'OWNER_INPUT',
      visibilityClass: 'OWNER_ONLY',
      metadata: { recipientEmail: link.recipientEmail ?? null },
    });

    return { message: 'Share link revoked' };
  }

  async getSharedPassport(token: string) {
    const link = await this.prisma.sharedPassportLink.findUnique({
      where: { token },
      include: { passport: true },
    });
    if (!link) throw new NotFoundException('Share link not found');
    // Previously deleted the row here on expiry, which destroyed the very
    // access history the owner's audit trail needs (security retest
    // finding P3) — an expired/revoked link is now kept, just rejected.
    if (link.revokedAt) throw new ForbiddenException('This share link has been revoked');
    if (link.expiresAt < new Date()) {
      throw new ForbiddenException('This share link has expired');
    }

    const passportId = link.passportId;
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        property: true,
        sections: {
          where: { skipped: false },
          orderBy: { order: 'asc' },
          include: {
            tasks: {
              orderBy: { order: 'asc' },
              include: {
                passportQuestions: {
                  where: { skipped: false },
                  include: { questionTemplate: true, answer: true },
                  orderBy: { createdAt: 'asc' },
                },
              },
            },
          },
        },
      },
    });
    if (!passport) throw new NotFoundException('Passport not found');

    const sectionKeys = passport.sections.map((s) => s.key);
    const sectionTemplates = await this.prisma.sectionTemplate.findMany({
      where: { key: { in: sectionKeys } },
      select: { key: true, helpContent: true, helpVideoUrl: true },
    });
    const stMap = new Map(sectionTemplates.map((st) => [st.key, st]));

    const propertyTenure = (passport.property as any)?.tenure ?? null;
    const isLeasehold = this.isLeaseholdTenure(propertyTenure);

    // Tenant-scoped shares of a landlord passport only expose the docs the
    // tenant is legally entitled to or that they need to keep on hand.
    const TENANT_VISIBLE_SECTIONS = new Set([
      'landlord_ast',
      'landlord_deposit',
      'landlord_how_to_rent',
      'landlord_right_to_rent',
      'landlord_gas_safety',
      'landlord_eicr',
      'landlord_epc',
    ]);

    const visibleSections = passport.sections.filter((s) => {
      if (s.key === 'leasehold' && !isLeasehold) return false;
      if (link.scope === 'tenant' && !TENANT_VISIBLE_SECTIONS.has(s.key)) return false;
      // A section the owner marked PRIVATE (Vault) must never reach an
      // anonymous, token-only share link viewer (security review
      // 2026-09-22, H4).
      if (s.visibility === 'PRIVATE') return false;
      return true;
    });

    // Document-level manifest for this specific link - see
    // filterAnswerFileUrls' comment. `null` (no manifest rows at all, e.g.
    // a link created before this feature existed, or one created with no
    // documentIds) falls back to PUBLISHED-only inside the filter.
    const manifestRows = await this.prisma.shareManifestDocument.findMany({
      where: { sharedPassportLinkId: link.id },
      select: { questionAnswerId: true },
    });
    const manifestIds = manifestRows.length
      ? new Set(manifestRows.map((m) => m.questionAnswerId).filter(Boolean) as string[])
      : null;
    await this.filterAnswerFileUrls(
      { sections: visibleSections },
      { kind: 'sharelink', manifestIds },
    );

    // Anonymous share-link viewer — sign any property-images URLs before
    // they leave the API (security retest finding S9); nothing else on
    // the property row carries a storage URL.
    const sharedProperty = { ...(passport.property as any), isLeasehold };
    if (Array.isArray(sharedProperty.images)) {
      sharedProperty.images = sharedProperty.images.map(
        (img: string) => this.files.signPublicUrlIfApplicable(img) ?? img,
      );
    }

    return {
      passport: { id: passport.id, addressLine1: passport.addressLine1, postcode: passport.postcode },
      property: sharedProperty,
      expiresAt: link.expiresAt,
      sections: visibleSections.map((s) => {
        const tpl = stMap.get(s.key);
        return {
          id: s.id, key: s.key, title: s.title, subtitle: s.subtitle,
          description: s.description, imageKey: s.imageKey, order: s.order,
          helpContent: tpl?.helpContent ?? null,
          tasks: s.tasks.map((t) => ({
            id: t.id, key: t.key, title: t.title, description: t.description, order: t.order,
            questions: t.passportQuestions.map((q) => ({
              id: q.id, type: q.questionTemplate.type, question: q.questionTemplate.title,
              description: q.questionTemplate.description, parts: q.questionTemplate.parts,
              options: q.questionTemplate.options, fields: q.questionTemplate.fields,
              answer: q.answer ? {
                answerText: q.answer.answerText, answerJson: q.answer.answerJson,
                fileUrl: q.answer.fileUrl, createdAt: q.answer.createdAt,
              } : null,
            })),
          })),
        };
      }),
    };
  }

  // ── AI Section Summary ───────────────────────────────────────────────────

  async getSectionAiSummary(passportId: string, sectionKey: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        buyerAccesses: { where: { userId } },
        collaborators: { where: { userId } },
        sections: {
          where: { key: sectionKey, skipped: false },
          include: {
            tasks: {
              include: {
                passportQuestions: {
                  where: { skipped: false },
                  include: { questionTemplate: true, answer: true },
                },
              },
            },
          },
        },
      },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    const isOwner = passport.ownerId === userId;
    if (!isOwner && !passport.collaborators.length && !passport.buyerAccesses.length) {
      throw new ForbiddenException('Access denied');
    }

    const section = passport.sections[0];
    if (!section) throw new NotFoundException('Section not found');

    // Build Q&A list
    const qaList: string[] = [];
    for (const task of section.tasks) {
      for (const pq of task.passportQuestions) {
        const q = pq.questionTemplate.title;
        let a = '';
        if (pq.answer) {
          a = pq.answer.answerText ?? '';
          if (!a && pq.answer.answerJson) {
            try {
              const j: any = typeof pq.answer.answerJson === 'string'
                ? JSON.parse(pq.answer.answerJson as string)
                : pq.answer.answerJson;
              a = j?.mainAnswer ?? j?.radioAnswer ?? j?.text ?? JSON.stringify(j);
            } catch { a = String(pq.answer.answerJson); }
          }
          if (!a && pq.answer.fileUrl) a = '[Document uploaded]';
        }
        if (a) qaList.push(`Q: ${q}\nA: ${a}`);
      }
    }

    if (!qaList.length) {
      return { summary: 'The seller has not yet answered any questions in this section.' };
    }

    const prompt = `You are a UK property buying assistant helping a buyer understand a property passport section.

Section: ${section.title}
${section.subtitle ? `Description: ${section.subtitle}` : ''}

Seller's answers:
${qaList.join('\n\n')}

Write a short, plain-English summary (3-5 sentences) of what these answers mean for the buyer.
Focus on: what is good news, what needs attention, and any questions the buyer should ask their solicitor.
Be factual, helpful, and concise. Do not repeat the questions verbatim.`;

    const completion = await this.groq.chat.completions.create({
      // llama-3.3-70b-versatile was retired from Groq's catalog — see the
      // matching note in chat.service.ts. gpt-oss-120b replaces it here too.
      // It's a reasoning model: it burns tokens on a separate `reasoning`
      // field before writing `content`, so max_tokens has to cover both or
      // the response gets cut off (finish_reason "length") with empty
      // content — confirmed live. reasoning_effort 'low' keeps that
      // overhead small for a task this short.
      model: 'openai/gpt-oss-120b',
      messages: [{ role: 'user', content: prompt }],
      max_tokens: 500,
      temperature: 0.4,
      reasoning_effort: 'low',
    } as any);

    return { summary: completion.choices[0]?.message?.content ?? 'Unable to generate summary.' };
  }

  // ── Buyer Notes ──────────────────────────────────────────────────────────

  async createBuyerNote(passportId: string, userId: string, text: string, sectionKey?: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        buyerAccesses: { where: { userId } },
        collaborators: { where: { userId } },
      },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    const isOwner = passport.ownerId === userId;
    if (!isOwner && !passport.collaborators.length && !passport.buyerAccesses.length) {
      throw new ForbiddenException('Access denied');
    }
    if (!text?.trim()) throw new BadRequestException('Note text is required');

    return this.prisma.buyerNote.create({
      data: { passportId, userId, text: text.trim(), sectionKey: sectionKey ?? null },
      select: { id: true, passportId: true, sectionKey: true, text: true, createdAt: true },
    });
  }

  async getBuyerNotes(passportId: string, userId: string) {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      include: {
        buyerAccesses: { where: { userId } },
        collaborators: { where: { userId } },
      },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    const isOwner = passport.ownerId === userId;
    if (!isOwner && !passport.collaborators.length && !passport.buyerAccesses.length) {
      throw new ForbiddenException('Access denied');
    }

    return this.prisma.buyerNote.findMany({
      where: { passportId, userId },
      orderBy: { createdAt: 'desc' },
      select: { id: true, passportId: true, sectionKey: true, text: true, createdAt: true },
    });
  }

  async deleteBuyerNote(noteId: string, userId: string) {
    const note = await this.prisma.buyerNote.findUnique({ where: { id: noteId } });
    if (!note) throw new NotFoundException('Note not found');
    if (note.userId !== userId) throw new ForbiddenException('Not your note');
    await this.prisma.buyerNote.delete({ where: { id: noteId } });
    return { deleted: true };
  }
}
