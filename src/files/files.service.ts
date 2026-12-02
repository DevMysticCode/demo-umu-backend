import { createHmac, timingSafeEqual } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { deriveHmacKey } from '../common/key-derivation';
import { isWithinCollaboratorScope } from '../common/collaborator-scope';
import { publicBucketAndFileFrom } from '../common/storage';
import { extractAnswerFileEntries } from '../common/answer-files';

/**
 * HMAC-signed URLs for sensitive file delivery.
 *
 * Goal: keep `<img src>` and `<a href>` working without the frontend
 * needing to attach an Authorization header. The URL itself carries
 * the entitlement.
 *
 * Sign:    /files/<path>?u=<userId>&exp=<unix>&sig=<hex>
 * Verify:  HMAC-SHA256(secret, `${userId}|${path}|${exp}`).digest('hex')
 *
 * Secret is an HKDF subkey derived from JWT_SECRET (see
 * common/key-derivation.ts), not JWT_SECRET itself — this used to sign
 * both JWTs and these URLs with the literal same key; a derived subkey
 * means compromising one doesn't compromise the other, and either can be
 * rotated independently by changing the subkey's `info` label (security
 * review 2026-09-22, L4). Rotating JWT_SECRET still invalidates every
 * signed URL, same as every JWT, since both derive from the same root.
 *
 * Ownership check (in verify()): we re-hit the DB to confirm the path
 * actually belongs to userId. Belt + braces: even if the HMAC is
 * somehow valid, the file is only served when the user can show
 * record-level access. Lookup order: UserDocument first (the explicit
 * "I uploaded this" surface), then QuestionAnswer (passport answers
 * the user authored).
 */

const SIG_TTL_SECONDS_DEFAULT = 60 * 60; // 1 hour
// Public-bucket links are shown in search results/listing pages a visitor
// may sit on for a while (and some pages cache the response) — longer
// than the private-file default, but still bounded so a leaked link
// doesn't work forever.
const PUBLIC_SIG_TTL_DEFAULT = 24 * 60 * 60; // 24 hours

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(private prisma: PrismaService) {}

  private secret(): Buffer {
    return deriveHmacKey('files-signed-url');
  }

  /**
   * Build the signed query string for `path` (e.g. `documents/abc.pdf`).
   * Returns just the query — callers prepend the route + base URL.
   */
  buildSignedQuery(path: string, userId: string, ttlSec = SIG_TTL_SECONDS_DEFAULT): string {
    const exp = Math.floor(Date.now() / 1000) + ttlSec;
    const sig = this.computeSig(path, userId, exp);
    const params = new URLSearchParams({ u: userId, exp: String(exp), sig });
    return params.toString();
  }

  /**
   * Build the full relative URL for a /uploads/<path> file. Callers
   * usually prepend the API base URL on top of this (documents.service
   * does that via BASE_URL).
   */
  buildSignedUrl(path: string, userId: string, ttlSec = SIG_TTL_SECONDS_DEFAULT): string {
    const cleanPath = path.replace(/^\/+|\/+$/g, '');
    return `/files/${cleanPath}?${this.buildSignedQuery(cleanPath, userId, ttlSec)}`;
  }

  /**
   * Validate the signature + expiry + DB ownership for a request to
   * /files/<path>. Returns the userId the URL was issued for on success;
   * throws otherwise. Callers use the userId to log access (the route
   * itself is unauth-required by design — JWT-on-img-tags doesn't work).
   */
  async verifyAndAuthorise(
    path: string,
    sig: string,
    exp: string,
    userId: string,
  ): Promise<{ userId: string }> {
    if (!path || !sig || !exp || !userId) {
      throw new Error('Missing signed URL parameters');
    }

    // 1. Expiry — cheap, fail fast.
    const expSec = Number(exp);
    if (!Number.isFinite(expSec) || expSec < Math.floor(Date.now() / 1000)) {
      throw new Error('Signed URL has expired');
    }

    // 2. HMAC — constant-time compare to avoid signature-timing leaks.
    const expected = this.computeSig(path, userId, expSec);
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error('Invalid signature');
    }

    // 3. DB ownership — even with a valid sig, refuse if the user
    // doesn't have a record that owns this file. Protects against
    // a stale signed URL being shared after revocation.
    const ownsFile = await this.userOwnsFilePath(userId, path);
    if (!ownsFile) {
      throw new Error('User does not own this file');
    }

    return { userId };
  }

  private computeSig(path: string, userId: string, exp: number): string {
    return createHmac('sha256', this.secret())
      .update(`${userId}|${path}|${exp}`)
      .digest('hex');
  }

  /**
   * Public-bucket (property-images, job-photos) signed URLs — security
   * retest finding S9. These have no owner to check a signature against
   * (that's the whole reason they're public — anonymous property search/
   * job-listing browsing), so unlike buildSignedUrl above there's no
   * userId in the signature and no DB ownership check on verify. What
   * this buys over a bare permanent public URL: every link expires and
   * rotates, so a stale/leaked link eventually stops working, and the
   * exact set of currently-valid file paths can never be enumerated or
   * guessed from the signature alone — only this server can mint one.
   */
  private publicSecret(): Buffer {
    return deriveHmacKey('public-files-signed-url');
  }

  private computePublicSig(path: string, exp: number): string {
    return createHmac('sha256', this.publicSecret())
      .update(`${path}|${exp}`)
      .digest('hex');
  }

  buildPublicSignedUrl(bucket: string, filename: string, ttlSec = PUBLIC_SIG_TTL_DEFAULT): string {
    const path = `${bucket}/${filename}`;
    const exp = Math.floor(Date.now() / 1000) + ttlSec;
    const sig = this.computePublicSig(path, exp);
    const params = new URLSearchParams({ exp: String(exp), sig });
    return `/uploads/${path}?${params.toString()}`;
  }

  verifyPublicSignature(path: string, sig: string, exp: string): void {
    if (!path || !sig || !exp) throw new Error('Missing signed URL parameters');
    const expSec = Number(exp);
    if (!Number.isFinite(expSec) || expSec < Math.floor(Date.now() / 1000)) {
      throw new Error('Signed URL has expired');
    }
    const expected = this.computePublicSig(path, expSec);
    const a = Buffer.from(sig, 'hex');
    const b = Buffer.from(expected, 'hex');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error('Invalid signature');
    }
  }

  /**
   * Re-sign a stored public-bucket URL for an outbound API response —
   * accepts any form it might be stored/received in (bare relative,
   * absolute with any host, already carrying a previous signature) and
   * returns a freshly signed, short-lived replacement. Anything that
   * isn't a PUBLIC_BUCKETS path (a private bucket's path, or an
   * unrelated external URL) is returned completely unchanged.
   */
  signPublicUrlIfApplicable(
    url: string | null | undefined,
    ttlSec?: number,
  ): string | null | undefined {
    if (!url) return url;
    const parsed = publicBucketAndFileFrom(url);
    if (!parsed) return url;
    return this.buildPublicSignedUrl(parsed.bucket, parsed.filename, ttlSec);
  }

  /**
   * Strip any signature/host a client's own copy of a public-bucket URL
   * might carry back down to the bare canonical '/uploads/<bucket>/<file>'
   * form, so a client that round-trips a signed URL we handed it (e.g.
   * reordering a property-image gallery) can never persist an expiring
   * value into the database. Non-public-bucket input passes through
   * unchanged.
   */
  canonicalizePublicUrl(url: string): string {
    const parsed = publicBucketAndFileFrom(url);
    return parsed ? `/uploads/${parsed.bucket}/${parsed.filename}` : url;
  }

  /**
   * Check the DB for a record proving this user owns `path`. The path
   * we receive is the relative form (e.g. `documents/abc.pdf`), but the
   * stored fileUrl can be either the bare leading-slashed form
   * (`/uploads/documents/abc.pdf`, S3 mode) or that same path prefixed
   * with BASE_URL (disk mode — see question.service.ts's
   * uploadQuestionFile). Match either, or this silently always misses in
   * disk-mode dev — which is exactly what was happening: every signed
   * URL for a QuestionAnswer file 403'd because this only ever checked
   * the bare form.
   *
   * Looks at the surfaces that currently produce signed URLs:
   *   - UserDocument — the explicit /documents upload
   *   - QuestionAnswer — passport question file answers (the user
   *     who answered the question owns the file)
   *   - avatars — shown across many in-app surfaces with no single
   *     relationship type in common (collaborator search, matched-buyer
   *     cards, collaborator lists) — gated on "is this a real,
   *     authenticated account" rather than a specific relationship,
   *     closing the actual gap (fully public, no-login access) without
   *     breaking any of those surfaces (security/launch review
   *     finding #12, 2026-11-13)
   *   - job-evidence — marketplace contract dispute photos, restricted
   *     to the customer/supplier on the specific MarketplacePayment
   *     the photo was attached to (finding #12)
   *
   * Extend here when new private-bucket surfaces come online (e.g. KYC)
   * so they get the same check for free.
   */
  private async userOwnsFilePath(userId: string, path: string): Promise<boolean> {
    const bareUrl = `/uploads/${path.replace(/^\/+/, '')}`;

    if (path.startsWith('avatars/')) {
      const viewer = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { id: true },
      });
      return !!viewer;
    }

    if (path.startsWith('job-evidence/')) {
      const payment = await this.prisma.marketplacePayment.findFirst({
        where: {
          evidencePhotos: { has: bareUrl },
          OR: [{ customerId: userId }, { supplierId: userId }],
        },
        select: { id: true },
      });
      return !!payment;
    }
    // Match by suffix, not a fixed list of [bare, current-BASE_URL]
    // candidates — a row stored with a stale BASE_URL (e.g. a
    // dev-time localhost URL that shipped before BASE_URL was set
    // correctly in production) never matched either candidate once
    // BASE_URL was fixed, permanently 403ing that file. Filenames are
    // random+timestamped, so a suffix match is exactly as specific as
    // an exact match — only the host prefix is being relaxed. See
    // uploadsPathFrom in common/storage.ts for the read-side version
    // of this same fix.
    const asDocument = await this.prisma.userDocument.findFirst({
      where: { userId, fileUrl: { endsWith: bareUrl } },
      select: { id: true },
    });
    if (asDocument) return true;

    // QuestionAnswer rows don't have a userId of their own — ownership
    // flows up through PassportQuestion → PassportSectionTask →
    // PassportSection → Passport. The owner always has access; a
    // collaborator only has access to files within their granted
    // sectionKeys/taskKeys scope (previously this just checked "is the
    // user a collaborator at all", which let a collaborator scoped to
    // one section download files from every other section too — security
    // review, 13 Oct 2026).
    //
    // A MULTIPART answer's files live in answerJson, not this fileUrl
    // column (see extractAnswerFileEntries' own comment), so the plain
    // fileUrl match above misses every one of those - scoped below to
    // just the passports this userId can already reach (owner or
    // collaborator), rather than scanning every QuestionAnswer in the
    // database for a JSON substring match.
    const candidateAnswers = await this.prisma.questionAnswer.findMany({
      where: {
        OR: [
          { fileUrl: { endsWith: bareUrl } },
          {
            passportQuestion: {
              passportSectionTask: {
                passportSection: {
                  passport: {
                    OR: [{ ownerId: userId }, { collaborators: { some: { userId } } }],
                  },
                },
              },
            },
          },
        ],
      },
      select: {
        fileUrl: true,
        answerJson: true,
        passportQuestion: {
          select: {
            passportSectionTask: {
              select: {
                key: true,
                passportSection: {
                  select: {
                    key: true,
                    passport: {
                      select: {
                        ownerId: true,
                        collaborators: {
                          where: { userId },
                          select: { sectionKeys: true, taskKeys: true },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });
    const asAnswer = candidateAnswers.find(
      (a) =>
        a.fileUrl?.endsWith(bareUrl) ||
        extractAnswerFileEntries(a.answerJson).some((f) => f.url.endsWith(bareUrl)),
    );
    if (asAnswer) {
      const passport = asAnswer.passportQuestion.passportSectionTask.passportSection.passport;
      if (passport.ownerId === userId) return true;
      const collaboratorRow = passport.collaborators[0];
      if (
        collaboratorRow &&
        isWithinCollaboratorScope(
          collaboratorRow.sectionKeys as string[] | null,
          collaboratorRow.taskKeys as Record<string, string[]> | null,
          asAnswer.passportQuestion.passportSectionTask.passportSection.key,
          asAnswer.passportQuestion.passportSectionTask.key,
        )
      ) {
        return true;
      }
    }

    return false;
  }
}
