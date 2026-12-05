import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import Stripe from 'stripe';
import { PrismaService } from '../prisma/prisma.service';
import { captureException } from '../common/sentry';
import { ServiceOrdersService } from '../service-orders/service-orders.service';

// £99 in pence. Mirrored once so the create-intent + display copy never drift.
export const PASSPORT_UNLOCK_AMOUNT_PENCE = 9900;

// Founding Homeowners pricing (client update, 2026-12-05): a single
// lifetime Property Passport price replaces the old three-tier split below.
// Identity (Persona) and ownership (HM Land Registry) verification are
// security processes, not separately priced products, so this is charged
// once per property regardless of which of those two checks this claim
// still actually needs to run - see createOwnerClaimPaymentIntent.
export const FOUNDING_HOMEOWNER_PASSPORT_AMOUNT_PENCE = 2999; // £29.99

// Legacy owner-claim tiers (pre-2026-12-05), kept only so historical
// PassportPayment rows and the amount comparisons in handleWebhook/receipts
// still read correctly - no longer used to price a NEW claim. Three tiers,
// priced by which of the two checks that claim still needed to pay for:
//   - KYC_ONLY_AMOUNT_PENCE: only KYC was still owed.
//   - OWNER_CLAIM_HMLR_ONLY_AMOUNT_PENCE: only HMLR was still owed.
//   - OWNER_CLAIM_KYC_PLUS_HMLR_AMOUNT_PENCE: neither was done yet.
export const KYC_ONLY_AMOUNT_PENCE = 1299; // £12.99
export const OWNER_CLAIM_KYC_PLUS_HMLR_AMOUNT_PENCE = 1999; // £19.99
export const OWNER_CLAIM_HMLR_ONLY_AMOUNT_PENCE = 700; // £7.00

@Injectable()
export class PaymentService {
  private readonly stripe: Stripe;
  private readonly logger = new Logger(PaymentService.name);

  constructor(
    private prisma: PrismaService,
    private serviceOrders: ServiceOrdersService,
  ) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
    this.stripe = new Stripe(key);
  }

  /**
   * Create a Stripe PaymentIntent for a passport buyer-unlock, persisted
   * as a `PassportPayment` row in status='pending'. The intent's metadata
   * carries the (userId, passportId, paymentId) triple so we can match
   * up the webhook callback later.
   *
   * Refuses if:
   *   - passport doesn't exist (404)
   *   - the requesting user IS the owner (400 — owners don't unlock their own)
   *   - the user already has buyer access for this passport (409)
   *   - a successful payment already exists for (user, passport) (409 —
   *     caller should hit /buyer-unlock instead)
   *
   * Re-use of an existing PENDING payment row for the same (user, passport)
   * is intentional — if the user opens the drawer twice, we hand back the
   * same Stripe clientSecret instead of stacking up dead intents.
   */
  async createPassportPaymentIntent(
    userId: string,
    passportId: string,
  ): Promise<{ clientSecret: string; paymentId: string }> {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { id: true, ownerId: true, status: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId === userId) {
      throw new BadRequestException('You already own this passport');
    }
    // Without this, a buyer who obtains a passport id before the owner
    // publishes it could still pay to unlock it - bypassing the owner's
    // publish/unpublish privacy control entirely (security review, 13 Oct
    // 2026).
    if (passport.status !== 'PUBLISHED') {
      throw new ForbiddenException('This passport is not yet published for buyers');
    }

    const existingAccess = await this.prisma.buyerPassportAccess.findUnique({
      where: { passportId_userId: { passportId, userId } },
    });
    if (existingAccess) {
      throw new ConflictException('You already have access to this passport');
    }

    const existingSuccess = await this.prisma.passportPayment.findFirst({
      where: { userId, passportId, status: 'succeeded' },
    });
    if (existingSuccess) {
      throw new ConflictException(
        'A successful payment already exists - call /passport/:id/buyer-unlock to grant access',
      );
    }

    // Reuse a still-pending intent if the user already started one.
    const pending = await this.prisma.passportPayment.findFirst({
      where: { userId, passportId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) {
      let reusable: { client_secret: string | null; status: string } | null = null;
      try {
        reusable = await this.stripe.paymentIntents.retrieve(
          pending.stripePaymentIntentId,
        );
      } catch (err) {
        // Stripe can't find it — most commonly the row predates a secret-key
        // rotation (test/live switch, or a new key in the same mode), so
        // the intent simply doesn't exist from this key's point of view.
        // Treat exactly like an aged-out intent rather than crashing the
        // request: supersede it below and mint a fresh one.
        this.logger.warn(`[payment] pending intent re-fetch failed, superseding: ${(err as any)?.message}`);
      }
      if (
        reusable &&
        reusable.status !== 'canceled' &&
        reusable.status !== 'succeeded' &&
        reusable.client_secret
      ) {
        return { clientSecret: reusable.client_secret, paymentId: pending.id };
      }
      // Pending row exists but the intent has aged out (or is unreachable
      // under the current key) — supersede it.
      await this.prisma.passportPayment.update({
        where: { id: pending.id },
        data: { status: 'failed' },
      });
    }

    // Create the DB row first so we can stamp its id into the intent
    // metadata — the webhook then looks the payment up by paymentId
    // (faster than indexing on stripePaymentIntentId, and unambiguous
    // if Stripe ever resends with a duplicate intent id).
    const payment = await this.prisma.passportPayment.create({
      data: {
        userId,
        passportId,
        amount: PASSPORT_UNLOCK_AMOUNT_PENCE,
        status: 'pending',
        stripePaymentIntentId: `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    });

    const intent = await this.stripe.paymentIntents.create({
      amount: PASSPORT_UNLOCK_AMOUNT_PENCE,
      currency: 'gbp',
      description: 'Property Passport unlock - UMovingU',
      automatic_payment_methods: { enabled: true },
      metadata: {
        umuType: 'passport_unlock',
        paymentId: payment.id,
        userId,
        passportId,
      },
    });

    if (!intent.client_secret) {
      await this.prisma.passportPayment.delete({ where: { id: payment.id } });
      throw new Error('Stripe returned no client_secret');
    }

    await this.prisma.passportPayment.update({
      where: { id: payment.id },
      data: { stripePaymentIntentId: intent.id },
    });

    return { clientSecret: intent.client_secret, paymentId: payment.id };
  }

  /**
   * Create a Stripe PaymentIntent for an owner-claim charge against a
   * passport that PassportService.createPassport already created in
   * PENDING_PAYMENT status - the flat Founding Homeowners Property Passport
   * price (FOUNDING_HOMEOWNER_PASSPORT_AMOUNT_PENCE), one-off per property.
   * Mirrors createPassportPaymentIntent's structure, but the payer IS the
   * owner here (that's the point).
   *
   * Refuses if:
   *   - passport doesn't exist (404)
   *   - the requesting user does NOT own the passport (403 — can't pay for
   *     someone else's claim)
   *   - the passport isn't in PENDING_PAYMENT (409 — already paid/activated,
   *     or was never a paid claim in the first place)
   */
  async createOwnerClaimPaymentIntent(
    userId: string,
    passportId: string,
  ): Promise<{
    clientSecret: string;
    paymentId: string;
    amount: number;
    kycAlreadyVerified: boolean;
    hmlrAlreadyVerified: boolean;
  }> {
    const passport = await this.prisma.passport.findUnique({
      where: { id: passportId },
      select: { id: true, ownerId: true, status: true, propertyId: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('You do not own this passport claim');
    }
    if (passport.status !== 'PENDING_PAYMENT') {
      throw new ConflictException(
        'This passport is not awaiting payment - it may already be active.',
      );
    }

    // Flat Founding Homeowners price (client update, 2026-12-05) - identity
    // and ownership verification are included, not separately priced, and
    // don't reduce the price when one or both were already done (e.g. a
    // reused Persona identity, or a second property for the same owner).
    const amount = FOUNDING_HOMEOWNER_PASSPORT_AMOUNT_PENCE;

    // Still read out (just no longer used to size the charge) - the
    // frontend uses these to show "already verified" vs "we'll verify
    // this now" independently per check, and to skip the Persona explainer
    // screen for a reused identity without a separate live status call
    // right after the Stripe redirect (see website frontends' claim flow -
    // a live call failing there used to wrongly re-show the explainer to
    // an already-verified owner).
    const ov = passport.propertyId
      ? await this.prisma.ownershipVerification.findUnique({
          where: { propertyId_userId: { propertyId: passport.propertyId, userId } },
          select: { kycAlreadyVerifiedAtStart: true, hmlrAlreadyVerifiedAtStart: true },
        })
      : null;
    const kycAlreadyVerified = ov?.kycAlreadyVerifiedAtStart === true;
    const hmlrAlreadyVerified = ov?.hmlrAlreadyVerifiedAtStart === true;

    const existingSuccess = await this.prisma.passportPayment.findFirst({
      where: { userId, passportId, status: 'succeeded' },
    });
    if (existingSuccess) {
      throw new ConflictException(
        'A successful payment already exists - call /passport/:id/activate to finish claiming',
      );
    }

    const pending = await this.prisma.passportPayment.findFirst({
      where: { userId, passportId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    if (pending) {
      let reusable: { client_secret: string | null; status: string } | null = null;
      try {
        reusable = await this.stripe.paymentIntents.retrieve(
          pending.stripePaymentIntentId,
        );
      } catch (err) {
        this.logger.warn(`[payment] pending intent re-fetch failed, superseding: ${(err as any)?.message}`);
      }
      if (
        reusable &&
        reusable.status !== 'canceled' &&
        reusable.status !== 'succeeded' &&
        reusable.client_secret
      ) {
        return {
          clientSecret: reusable.client_secret,
          paymentId: pending.id,
          amount: pending.amount,
          kycAlreadyVerified,
          hmlrAlreadyVerified,
        };
      }
      await this.prisma.passportPayment.update({
        where: { id: pending.id },
        data: { status: 'failed' },
      });
    }

    const payment = await this.prisma.passportPayment.create({
      data: {
        userId,
        passportId,
        amount,
        status: 'pending',
        stripePaymentIntentId: `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      },
    });

    const intent = await this.stripe.paymentIntents.create({
      amount,
      currency: 'gbp',
      description: 'Founding Homeowner Property Passport - lifetime access - UMovingU',
      automatic_payment_methods: { enabled: true },
      metadata: {
        umuType: 'owner_claim',
        paymentId: payment.id,
        userId,
        passportId,
      },
    });

    if (!intent.client_secret) {
      await this.prisma.passportPayment.delete({ where: { id: payment.id } });
      throw new Error('Stripe returned no client_secret');
    }

    await this.prisma.passportPayment.update({
      where: { id: payment.id },
      data: { stripePaymentIntentId: intent.id },
    });

    return {
      clientSecret: intent.client_secret,
      paymentId: payment.id,
      amount,
      kycAlreadyVerified,
      hmlrAlreadyVerified,
    };
  }

  /**
   * Webhook entry point. The controller hands us the raw body bytes and
   * the Stripe-Signature header; we verify with the endpoint secret and
   * update the matching PassportPayment row.
   *
   * Idempotent: replaying the same event leaves the row in the same state.
   */
  async handleWebhook(rawBody: Buffer, signature: string): Promise<{ received: true }> {
    const secret = process.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
      throw new BadRequestException('Webhook secret not configured');
    }

    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch (err: any) {
      this.logger.warn(`Stripe webhook signature failed: ${err?.message}`);
      throw new BadRequestException('Invalid signature');
    }

    // We only handle passport-unlock + owner-claim events here — both
    // write to the same PassportPayment table with the same status
    // lifecycle. Marketplace payments use their own metadata + their own
    // state machine — the umuType tag keeps the flows from cross-contaminating.
    // 'service_order' (Searches/Surveys ordering) is forwarded to
    // ServiceOrdersService, which owns that table's lifecycle.
    const intent = event.data.object as Stripe.PaymentIntent;
    const umuType = intent.metadata?.umuType;
    if (umuType === 'service_order') {
      await this.serviceOrders.handlePaymentEvent(event);
      return { received: true };
    }
    if (umuType !== 'passport_unlock' && umuType !== 'owner_claim') {
      return { received: true };
    }

    const paymentId = intent.metadata?.paymentId;
    if (!paymentId) {
      this.logger.warn(
        `[stripe webhook] ${umuType} event missing paymentId metadata (intent ${intent.id})`,
      );
      return { received: true };
    }

    switch (event.type) {
      case 'payment_intent.succeeded':
        await this.prisma.passportPayment.updateMany({
          where: { id: paymentId, status: { not: 'refunded' } },
          data: { status: 'succeeded', succeededAt: new Date() },
        });
        break;
      case 'payment_intent.payment_failed':
      case 'payment_intent.canceled':
        await this.prisma.passportPayment.updateMany({
          where: { id: paymentId, status: 'pending' },
          data: { status: 'failed' },
        });
        break;
      case 'charge.refunded':
        await this.prisma.passportPayment.updateMany({
          where: { id: paymentId, status: 'succeeded' },
          data: { status: 'refunded', refundedAt: new Date() },
        });
        break;
      default:
        this.logger.debug(`[stripe webhook] ignoring ${event.type} for ${paymentId}`);
    }

    return { received: true };
  }

  /**
   * Used by `createBuyerAccess` to confirm a payment is real before granting
   * access. Belt + braces: we first check the DB (webhook updated), then
   * fall back to a synchronous Stripe API check so a webhook lag doesn't
   * block a paying user.
   */
  async hasSuccessfulPayment(userId: string, passportId: string): Promise<boolean> {
    const row = await this.prisma.passportPayment.findFirst({
      where: { userId, passportId, status: 'succeeded' },
    });
    if (row) return true;

    const pending = await this.prisma.passportPayment.findFirst({
      where: { userId, passportId, status: 'pending' },
      orderBy: { createdAt: 'desc' },
    });
    if (!pending) return false;

    try {
      const intent = await this.stripe.paymentIntents.retrieve(
        pending.stripePaymentIntentId,
      );
      if (intent.status === 'succeeded') {
        await this.prisma.passportPayment.update({
          where: { id: pending.id },
          data: { status: 'succeeded', succeededAt: new Date() },
        });
        return true;
      }
    } catch (err) {
      this.logger.warn(`[payment] sync re-fetch failed: ${(err as any)?.message}`);
      // Sentry: this is the failover path that lets paying users unlock
      // when the webhook hasn't fired. If it's failing, the user is
      // either blocked (we return false) or double-charging risk. Alert.
      captureException(err, { route: 'payment.hasSuccessfulPayment' });
    }
    return false;
  }
}
