import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

const globalForPrisma = global as unknown as { prisma: PrismaClient };

// Security/launch review finding #11: no connection_limit was ever
// set on DATABASE_URL, so Prisma used its default (num_cpus * 2 + 1,
// per-process) — fine for one instance, but the first real multiplier
// problem once there's more than one: N instances each opening that
// many connections can exceed Postgres's max_connections with no
// obvious error pointing back at this. Pinning a sane default here
// means it's explicit and tunable (DATABASE_CONNECTION_LIMIT) rather
// than implicit and scaling with whatever CPU count a given host
// happens to have. Only appends the param when the URL doesn't
// already set one, so an operator who deliberately tuned it isn't
// silently overridden.
function withConnectionLimit(url: string): string {
  if (/[?&]connection_limit=/.test(url)) return url;
  const limit = process.env.DATABASE_CONNECTION_LIMIT ?? '10';
  const separator = url.includes('?') ? '&' : '?';
  return `${url}${separator}connection_limit=${limit}`;
}

const getPrismaClient = () => {
  let prisma = globalForPrisma.prisma;

  if (!prisma) {
    const rawUrl = process.env.DATABASE_URL;
    prisma = rawUrl
      ? new PrismaClient({ datasourceUrl: withConnectionLimit(rawUrl) })
      : new PrismaClient();
    if (rawUrl && !/[?&]connection_limit=/.test(rawUrl)) {
      new Logger('PrismaService').log(
        `DATABASE_URL has no connection_limit - defaulting to ${
          process.env.DATABASE_CONNECTION_LIMIT ?? '10'
        } per instance (security/launch review finding #11). Set DATABASE_CONNECTION_LIMIT or add ?connection_limit=N to DATABASE_URL to override.`,
      );
    }
  }

  if (process.env.NODE_ENV !== 'production') {
    globalForPrisma.prisma = prisma;
  }

  return prisma;
};

@Injectable()
export class PrismaService implements OnModuleInit, OnModuleDestroy {
  private prisma: PrismaClient;

  constructor() {
    this.prisma = getPrismaClient();
  }

  async onModuleInit() {
    // Retry connect with exponential backoff. Transient DNS resolver
    // hiccups on dev machines (and cold Railway proxy warm-ups on prod
    // cold-start) previously crashed the whole app boot on the first
    // failure, leaving the developer looking at "Can't reach database
    // server" for a config that was working seconds earlier. Five
    // attempts spanning ~15 seconds catches every real transient we've
    // seen; a persistent misconfiguration still surfaces the underlying
    // error at the end.
    const MAX_ATTEMPTS = 5;
    let lastErr: unknown = null;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        console.log(
          `Connecting to database${attempt === 1 ? '' : ` (attempt ${attempt}/${MAX_ATTEMPTS})`}...`,
        );
        await this.prisma.$connect();
        console.log('Database connected successfully!');
        return;
      } catch (err) {
        lastErr = err;
        if (attempt === MAX_ATTEMPTS) break;
        const delayMs = Math.min(1_000 * Math.pow(2, attempt - 1), 8_000);
        console.warn(
          `Database connect failed (${(err as Error)?.message ?? err}). Retrying in ${delayMs}ms…`,
        );
        await new Promise((r) => setTimeout(r, delayMs));
      }
    }
    throw lastErr;
  }

  async onModuleDestroy() {
    await this.prisma.$disconnect();
  }

  // Expose prisma client methods
  $transaction = (...args: any[]) => (this.prisma as any).$transaction(...args);
  $executeRawUnsafe = (...args: any[]) => (this.prisma as any).$executeRawUnsafe(...args);

  get user() {
    return this.prisma.user;
  }

  get otpCode() {
    return this.prisma.otpCode;
  }

  get refreshToken() {
    return this.prisma.refreshToken;
  }

  get usedResetToken() {
    return this.prisma.usedResetToken;
  }

  get passport() {
    return this.prisma.passport;
  }

  get passportActivity() {
    return this.prisma.passportActivity;
  }

  get passportSection() {
    return this.prisma.passportSection;
  }

  get passportSectionTask() {
    return this.prisma.passportSectionTask;
  }

  get questionTemplate() {
    return this.prisma.questionTemplate;
  }

  get sectionTemplate() {
    return this.prisma.sectionTemplate;
  }

  get passportQuestion() {
    return this.prisma.passportQuestion;
  }

  get questionAnswer() {
    return this.prisma.questionAnswer;
  }

  get documentAccessGrant() {
    return this.prisma.documentAccessGrant;
  }

  get shareManifestDocument() {
    return this.prisma.shareManifestDocument;
  }

  get passportCollaborator() {
    return this.prisma.passportCollaborator;
  }

  get property() {
    return this.prisma.property;
  }

  get userPreference() {
    return this.prisma.userPreference;
  }

  get passportCollection() {
    return this.prisma.passportCollection;
  }

  get passportCollectionItem() {
    return this.prisma.passportCollectionItem;
  }

  get ownershipVerification() {
    return this.prisma.ownershipVerification;
  }

  get buyerPassportAccess() {
    return this.prisma.buyerPassportAccess;
  }

  get userAddress() {
    return this.prisma.userAddress;
  }

  get userCompany() {
    return this.prisma.userCompany;
  }

  get userSolicitor() {
    return this.prisma.userSolicitor;
  }

  get userCollaborator() {
    return this.prisma.userCollaborator;
  }

  get userDocument() {
    return this.prisma.userDocument;
  }

  get userWishlist() {
    return this.prisma.userWishlist;
  }

  get userSavedProperty() {
    return this.prisma.userSavedProperty;
  }

  get recentlyViewedProperty() {
    return this.prisma.recentlyViewedProperty;
  }

  get propertyWatch() {
    return this.prisma.propertyWatch;
  }

  get userReminder() {
    return this.prisma.userReminder;
  }

  get supportRequest() {
    return this.prisma.supportRequest;
  }

  get video() {
    return this.prisma.video;
  }

  get videoProgress() {
    return this.prisma.videoProgress;
  }

  get homeScoreResult() {
    return this.prisma.homeScoreResult;
  }

  get pointsLedgerEntry() {
    return this.prisma.pointsLedgerEntry;
  }

  get rewardAction() {
    return this.prisma.rewardAction;
  }

  get stampDefinition() {
    return this.prisma.stampDefinition;
  }

  get userStamp() {
    return this.prisma.userStamp;
  }

  get rewardCatalogueItem() {
    return this.prisma.rewardCatalogueItem;
  }

  get workType() {
    return this.prisma.workType;
  }

  get propertyWork() {
    return this.prisma.propertyWork;
  }

  get valuationSnapshot() {
    return this.prisma.valuationSnapshot;
  }

  get pricePaidTransaction() {
    return this.prisma.pricePaidTransaction;
  }

  get sharedPassportLink() {
    return this.prisma.sharedPassportLink;
  }

  get tenancySignLink() {
    return this.prisma.tenancySignLink;
  }

  get buyerNote() {
    return this.prisma.buyerNote;
  }

  get buyerProfile() {
    return this.prisma.buyerProfile;
  }

  get buyerProfileShare() {
    return this.prisma.buyerProfileShare;
  }

  get verifierOrg() {
    return this.prisma.verifierOrg;
  }
  get verifierClient() {
    return this.prisma.verifierClient;
  }
  get accessRequest() {
    return this.prisma.accessRequest;
  }
  get accessGrant() {
    return this.prisma.accessGrant;
  }
  get accessLog() {
    return this.prisma.accessLog;
  }

  get propertySearchLog() {
    return this.prisma.propertySearchLog;
  }

  get marketplaceCategory() {
    return this.prisma.marketplaceCategory;
  }

  get marketplaceJob() {
    return this.prisma.marketplaceJob;
  }

  get marketplaceOffer() {
    return this.prisma.marketplaceOffer;
  }

  get marketplaceThread() {
    return this.prisma.marketplaceThread;
  }

  get marketplaceMessage() {
    return this.prisma.marketplaceMessage;
  }

  get marketplacePayment() {
    return this.prisma.marketplacePayment;
  }

  get marketplaceReview() {
    return this.prisma.marketplaceReview;
  }

  // ── Phase 1 messaging + notifications ────────────────────────────
  // Shared conversation infra used by matched-buyer messaging, viewing
  // requests, share-passport CTAs, and (Phase 4) the marketplace once
  // its adapter migrates. Each getter is a straight pass-through to
  // the generated Prisma client — the manual re-export exists because
  // the Windows Prisma build won't hot-pick new models via `this[key]`
  // without a getter, per the project's schema-change workflow.
  get conversation() {
    return this.prisma.conversation;
  }

  get conversationParticipant() {
    return this.prisma.conversationParticipant;
  }

  get message() {
    return this.prisma.message;
  }

  get notification() {
    return this.prisma.notification;
  }

  get notificationPreference() {
    return this.prisma.notificationPreference;
  }

  get viewingRequest() {
    return this.prisma.viewingRequest;
  }

  get passportPayment() {
    return this.prisma.passportPayment;
  }

  get serviceOrder() {
    return this.prisma.serviceOrder;
  }

  get pushToken() {
    return this.prisma.pushToken;
  }

  get founderNumber() {
    return this.prisma.founderNumber;
  }

  get userInterest() {
    return this.prisma.userInterest;
  }

  get passportCollaboratorInvite() {
    return this.prisma.passportCollaboratorInvite;
  }

  get questionSourceMapping() {
    return this.prisma.questionSourceMapping;
  }

  get questionAnswerGuidance() {
    return this.prisma.questionAnswerGuidance;
  }

  get resolutionPathway() {
    return this.prisma.resolutionPathway;
  }

  get pathwayQuestionLink() {
    return this.prisma.pathwayQuestionLink;
  }

  get pathwayJourney() {
    return this.prisma.pathwayJourney;
  }

  get captureEvent() {
    return this.prisma.captureEvent;
  }

  get llcSearch() {
    return this.prisma.llcSearch;
  }

  get llcCharge() {
    return this.prisma.llcCharge;
  }

  get passportEvent() {
    return this.prisma.passportEvent;
  }

  get passportAction() {
    return this.prisma.passportAction;
  }

  get passportRule() {
    return this.prisma.passportRule;
  }

  get documentVersion() {
    return this.prisma.documentVersion;
  }
}
