import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import Stripe from 'stripe';
import { Resend } from 'resend';
import { PrismaService } from '../prisma/prisma.service';
import { CreateServiceOrderDto } from './dto/create-service-order.dto';
import {
  ServiceOrderCatalogueItem,
  catalogueFor,
} from './service-order-catalogue';

/**
 * Searches/Surveys ordering (client prototype, 2026-12-05). There is no
 * live supplier integration (tmgroup/Houzecheck-style) yet, so this takes
 * a REAL Stripe payment (unlike the prototype's "Simulate Stripe payment"
 * mock) but fulfilment is manual: every paid or quote-requested order
 * emails the ops team, and status moves forward by staff action, not by
 * any supplier webhook.
 */
@Injectable()
export class ServiceOrdersService {
  private readonly stripe: Stripe;
  private readonly logger = new Logger(ServiceOrdersService.name);

  constructor(private prisma: PrismaService) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
    this.stripe = new Stripe(key);
  }

  /**
   * Validates the basket against the catalogue, snapshots the chosen
   * items' price, and either:
   *   - basket is 100% quote-only items → creates the order as
   *     'quote_requested' immediately (no Stripe involved), or
   *   - basket has at least one priced item → creates it as
   *     'pending_payment' and returns a Stripe PaymentIntent for the
   *     priced subtotal (quote-only items in a mixed basket are still
   *     recorded, just not charged for).
   */
  async createOrder(
    userId: string,
    dto: CreateServiceOrderDto,
  ): Promise<{
    orderId: string;
    reference: string;
    status: string;
    totalAmountPence: number;
    quoteOnly: boolean;
    clientSecret: string | null;
  }> {
    const passport = await this.prisma.passport.findUnique({
      where: { id: dto.passportId },
      select: { id: true, ownerId: true },
    });
    if (!passport) throw new NotFoundException('Passport not found');
    if (passport.ownerId !== userId) {
      throw new ForbiddenException('You do not own this passport');
    }

    const catalogue = catalogueFor(dto.section);
    const uniqueIds = Array.from(new Set(dto.itemIds));
    const items: ServiceOrderCatalogueItem[] = uniqueIds.map((id) => {
      const item = catalogue.find((c) => c.id === id);
      if (!item) {
        throw new BadRequestException(`Unknown ${dto.section} catalogue item: ${id}`);
      }
      return item;
    });

    if (dto.section === 'searches' && uniqueIds.includes('pack') && uniqueIds.length > 1) {
      throw new BadRequestException(
        'The essential search pack cannot be combined with individual searches',
      );
    }
    if (dto.section === 'surveys' && uniqueIds.length > 1) {
      throw new BadRequestException('Only one survey or valuation can be ordered at a time');
    }
    if (uniqueIds.includes('special') && !dto.specialIssueDescription?.trim()) {
      throw new BadRequestException(
        'specialIssueDescription is required when ordering a Specialist survey',
      );
    }
    if (!dto.consent) {
      throw new BadRequestException('Consent to share details with the service provider is required');
    }

    const totalAmountPence = items.reduce((sum, i) => sum + (i.pricePence ?? 0), 0);
    const quoteOnly = items.every((i) => i.pricePence === null);

    const reference = `UMU-SRV-${Date.now().toString(36).toUpperCase()}`;

    const order = await this.prisma.serviceOrder.create({
      data: {
        userId,
        passportId: dto.passportId,
        section: dto.section,
        items: items as unknown as any,
        totalAmountPence,
        quoteOnly,
        propertyAddress: dto.propertyAddress,
        postcode: dto.postcode,
        purpose: dto.purpose,
        accessPreferences: dto.accessPreferences ?? null,
        specialIssueDescription: dto.specialIssueDescription ?? null,
        contactName: dto.contactName,
        contactEmail: dto.contactEmail,
        contactPhone: dto.contactPhone ?? null,
        consentAt: new Date(),
        status: quoteOnly ? 'quote_requested' : 'pending_payment',
        reference,
      },
    });

    if (quoteOnly) {
      await this.notifyOps(order.id);
      return {
        orderId: order.id,
        reference,
        status: order.status,
        totalAmountPence,
        quoteOnly,
        clientSecret: null,
      };
    }

    const intent = await this.stripe.paymentIntents.create({
      amount: totalAmountPence,
      currency: 'gbp',
      description: `${dto.section === 'searches' ? 'Property search' : 'Property survey'} order ${reference} - UMovingU`,
      automatic_payment_methods: { enabled: true },
      metadata: {
        umuType: 'service_order',
        serviceOrderId: order.id,
        userId,
        passportId: dto.passportId,
      },
    });

    if (!intent.client_secret) {
      await this.prisma.serviceOrder.delete({ where: { id: order.id } });
      throw new Error('Stripe returned no client_secret');
    }

    await this.prisma.serviceOrder.update({
      where: { id: order.id },
      data: { stripePaymentIntentId: intent.id },
    });

    return {
      orderId: order.id,
      reference,
      status: order.status,
      totalAmountPence,
      quoteOnly,
      clientSecret: intent.client_secret,
    };
  }

  async listMyOrders(userId: string) {
    return this.prisma.serviceOrder.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  async getOrder(userId: string, orderId: string) {
    const order = await this.prisma.serviceOrder.findUnique({ where: { id: orderId } });
    if (!order || order.userId !== userId) throw new NotFoundException('Order not found');
    return order;
  }

  /**
   * Called from PaymentService.handleWebhook when a PaymentIntent carries
   * `umuType: 'service_order'` — kept here (not in PaymentService) so the
   * order lifecycle + ops notification stay next to the rest of this
   * module's logic.
   */
  async handlePaymentEvent(event: Stripe.Event): Promise<void> {
    const intent = event.data.object as Stripe.PaymentIntent;
    const orderId = intent.metadata?.serviceOrderId;
    if (!orderId) return;

    switch (event.type) {
      case 'payment_intent.succeeded': {
        const updated = await this.prisma.serviceOrder.updateMany({
          where: { id: orderId, status: 'pending_payment' },
          data: { status: 'paid', paidAt: new Date() },
        });
        if (updated.count > 0) await this.notifyOps(orderId);
        break;
      }
      case 'payment_intent.payment_failed':
      case 'payment_intent.canceled':
        await this.prisma.serviceOrder.updateMany({
          where: { id: orderId, status: 'pending_payment' },
          data: { status: 'cancelled' },
        });
        break;
      default:
        break;
    }
  }

  /**
   * Best-effort email to the ops inbox so a human actually places the
   * order with the real supplier — there is no automated fulfilment.
   * Silently no-ops if SERVICE_ORDERS_NOTIFY_EMAIL isn't configured
   * (logs instead), matching NotificationsService's "never throws"
   * philosophy for non-critical delivery channels.
   */
  private async notifyOps(orderId: string): Promise<void> {
    const to = process.env.SERVICE_ORDERS_NOTIFY_EMAIL;
    const order = await this.prisma.serviceOrder.findUnique({ where: { id: orderId } });
    if (!order) return;

    if (!to) {
      this.logger.warn(
        `[service-orders] SERVICE_ORDERS_NOTIFY_EMAIL not set - order ${order.reference} (${order.status}) was not emailed to ops`,
      );
      return;
    }

    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM ?? 'UMovingU <info@umovingu.io>';
      const items = (order.items as unknown as ServiceOrderCatalogueItem[])
        .map((i) => `- ${i.name}${i.pricePence === null ? ' (quote required)' : ` - £${(i.pricePence / 100).toFixed(2)}`}`)
        .join('\n');
      await resend.emails.send({
        from,
        to: [to],
        subject: `${order.status === 'quote_requested' ? 'Quote requested' : 'New paid order'}: ${order.reference}`,
        html: `
          <p><strong>Reference:</strong> ${order.reference}</p>
          <p><strong>Section:</strong> ${order.section}</p>
          <p><strong>Status:</strong> ${order.status}</p>
          <p><strong>Items:</strong><br>${items.replace(/\n/g, '<br>')}</p>
          <p><strong>Total:</strong> ${order.quoteOnly ? 'Quote required' : `£${(order.totalAmountPence / 100).toFixed(2)}`}</p>
          <p><strong>Property:</strong> ${order.propertyAddress}, ${order.postcode}</p>
          <p><strong>Purpose:</strong> ${order.purpose}</p>
          ${order.accessPreferences ? `<p><strong>Access preferences:</strong> ${order.accessPreferences}</p>` : ''}
          ${order.specialIssueDescription ? `<p><strong>Issue described:</strong> ${order.specialIssueDescription}</p>` : ''}
          <p><strong>Contact:</strong> ${order.contactName} - ${order.contactEmail}${order.contactPhone ? ` - ${order.contactPhone}` : ''}</p>
          <p>Place this with the real supplier and update its status via the admin endpoints once actioned.</p>
        `,
      });
    } catch (err) {
      this.logger.warn(
        `[service-orders] ops notification email failed for ${order.reference}: ${(err as Error)?.message}`,
      );
    }
  }
}
