import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Resend } from 'resend';
import { PrismaService } from '../prisma/prisma.service';
import { CreateServiceOrderDto } from './dto/create-service-order.dto';
import {
  ServiceOrderCatalogueItem,
  catalogueFor,
} from './service-order-catalogue';

/**
 * Searches/Surveys "ask UMovingU to arrange this" requests (client
 * request, 2026-12-05 - replaces the original Stripe-charged ordering
 * flow built earlier the same day). There is no live supplier
 * integration and no way to track a third party's fulfilment status,
 * so this never takes payment: it just captures what we already know
 * about the property/owner plus whatever the customer fills in, emails
 * the ops team to action manually, and confirms to the customer that
 * their request has been logged.
 */
@Injectable()
export class ServiceOrdersService {
  private readonly logger = new Logger(ServiceOrdersService.name);

  constructor(private prisma: PrismaService) {}

  async createOrder(
    userId: string,
    dto: CreateServiceOrderDto,
  ): Promise<{ orderId: string; reference: string; status: string }> {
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
      throw new BadRequestException('Only one survey or valuation can be requested at a time');
    }
    if (uniqueIds.includes('special') && !dto.specialIssueDescription?.trim()) {
      throw new BadRequestException(
        'specialIssueDescription is required when requesting a Specialist survey',
      );
    }
    if (!dto.consent) {
      throw new BadRequestException('Consent to share details with our team is required');
    }

    const reference = `UMU-SRV-${Date.now().toString(36).toUpperCase()}`;

    const order = await this.prisma.serviceOrder.create({
      data: {
        userId,
        passportId: dto.passportId,
        section: dto.section,
        items: items as unknown as any,
        propertyAddress: dto.propertyAddress,
        postcode: dto.postcode,
        purpose: dto.purpose,
        accessPreferences: dto.accessPreferences ?? null,
        specialIssueDescription: dto.specialIssueDescription ?? null,
        contactName: dto.contactName,
        contactEmail: dto.contactEmail,
        contactPhone: dto.contactPhone ?? null,
        consentAt: new Date(),
        status: 'submitted',
        reference,
      },
    });

    await Promise.all([this.notifyOps(order.id), this.notifyCustomer(order.id)]);

    return { orderId: order.id, reference, status: order.status };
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

  private itemsSummary(order: { items: unknown }): string {
    return (order.items as unknown as ServiceOrderCatalogueItem[])
      .map((i) => `- ${i.name}`)
      .join('\n');
  }

  /**
   * Best-effort email to the ops inbox so a human actually follows up
   * with the customer — there is no automated fulfilment. Silently
   * no-ops if SERVICE_ORDERS_NOTIFY_EMAIL isn't configured (logs
   * instead), matching NotificationsService's "never throws"
   * philosophy for non-critical delivery channels.
   */
  private async notifyOps(orderId: string): Promise<void> {
    const to = process.env.SERVICE_ORDERS_NOTIFY_EMAIL;
    const order = await this.prisma.serviceOrder.findUnique({ where: { id: orderId } });
    if (!order) return;

    if (!to) {
      this.logger.warn(
        `[service-orders] SERVICE_ORDERS_NOTIFY_EMAIL not set - request ${order.reference} was not emailed to ops`,
      );
      return;
    }

    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM ?? 'UMovingU <info@umovingu.io>';
      await resend.emails.send({
        from,
        to: [to],
        subject: `New ${order.section === 'searches' ? 'search' : 'survey'} request: ${order.reference}`,
        html: `
          <p><strong>Reference:</strong> ${order.reference}</p>
          <p><strong>Section:</strong> ${order.section}</p>
          <p><strong>Items requested:</strong><br>${this.itemsSummary(order).replace(/\n/g, '<br>')}</p>
          <p><strong>Property:</strong> ${order.propertyAddress}, ${order.postcode}</p>
          <p><strong>Purpose:</strong> ${order.purpose}</p>
          ${order.accessPreferences ? `<p><strong>Access preferences:</strong> ${order.accessPreferences}</p>` : ''}
          ${order.specialIssueDescription ? `<p><strong>Issue described:</strong> ${order.specialIssueDescription}</p>` : ''}
          <p><strong>Contact:</strong> ${order.contactName} - ${order.contactEmail}${order.contactPhone ? ` - ${order.contactPhone}` : ''}</p>
          <p>No payment has been taken. Follow up with the customer directly to arrange this and update its status via the admin endpoints once actioned.</p>
        `,
      });
    } catch (err) {
      this.logger.warn(
        `[service-orders] ops notification email failed for ${order.reference}: ${(err as Error)?.message}`,
      );
    }
  }

  /**
   * Confirms to the customer that their request was logged, so they
   * aren't left wondering whether it went through with no payment
   * screen to confirm it.
   */
  private async notifyCustomer(orderId: string): Promise<void> {
    const order = await this.prisma.serviceOrder.findUnique({ where: { id: orderId } });
    if (!order) return;

    try {
      const resend = new Resend(process.env.RESEND_API_KEY);
      const from = process.env.RESEND_FROM ?? 'UMovingU <info@umovingu.io>';
      await resend.emails.send({
        from,
        to: [order.contactEmail],
        subject: `We've got your request - ${order.reference}`,
        html: `
          <p>Hi ${order.contactName},</p>
          <p>Thanks for your ${order.section === 'searches' ? 'search' : 'survey'} request. We've logged it under reference <strong>${order.reference}</strong> and someone from the UMovingU team will be in touch shortly to help arrange it.</p>
          <p><strong>What you requested:</strong><br>${this.itemsSummary(order).replace(/\n/g, '<br>')}</p>
          <p><strong>Property:</strong> ${order.propertyAddress}, ${order.postcode}</p>
          <p>No payment has been taken for this request.</p>
          <p>Thanks,<br>The UMovingU team</p>
        `,
      });
    } catch (err) {
      this.logger.warn(
        `[service-orders] customer confirmation email failed for ${order.reference}: ${(err as Error)?.message}`,
      );
    }
  }
}
