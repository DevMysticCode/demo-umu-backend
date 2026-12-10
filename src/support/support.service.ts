import { Injectable, Logger } from '@nestjs/common';
import { IsEmail, IsString, MinLength } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { Resend } from 'resend';
import { PrismaService } from '../prisma/prisma.service';
import { escapeForEmail, sanitizeForEmailSubject } from '../common/escape-html';

// The global ValidationPipe runs with `whitelist: true`, which strips any
// property that has no class-validator decorator. Without these, every
// field on this DTO was being stripped before it reached the service —
// the request body arrived as `{}` and Prisma rejected the create() call
// with a generic "Invalid data supplied", silently breaking every
// support/contact submission.
export class CreateSupportRequestDto {
  @ApiProperty({ description: "Submitter's name." })
  @IsString()
  @MinLength(1)
  name: string;

  @ApiProperty({ description: "Submitter's email address, for the support team to reply to." })
  @IsEmail()
  email: string;

  @ApiProperty({ description: 'Subject line of the request.' })
  @IsString()
  @MinLength(1)
  subject: string;

  @ApiProperty({ description: 'The support request message.' })
  @IsString()
  @MinLength(1)
  message: string;
}

const PRESS_TOPIC = 'Press & media';
const PRESS_EMAIL = 'press@openproperty.io';
const SUPPORT_EMAIL = 'hello@umovingu.io';

@Injectable()
export class SupportService {
  private readonly logger = new Logger(SupportService.name);
  private readonly resend = process.env.RESEND_API_KEY
    ? new Resend(process.env.RESEND_API_KEY)
    : null;

  constructor(private readonly prisma: PrismaService) {}

  async createRequest(dto: CreateSupportRequestDto) {
    const ticketNumber = `SUP-${Date.now().toString(36).toUpperCase()}`;
    const request = await this.prisma.supportRequest.create({
      data: {
        ticketNumber,
        name: dto.name,
        email: dto.email,
        subject: dto.subject,
        message: dto.message,
      },
    });

    await this.sendNotificationEmail(dto, ticketNumber);

    return request;
  }

  private async sendNotificationEmail(dto: CreateSupportRequestDto, ticketNumber: string) {
    if (!this.resend) {
      this.logger.warn('RESEND_API_KEY not set — skipping contact notification email');
      return;
    }

    const to = dto.subject === PRESS_TOPIC ? PRESS_EMAIL : SUPPORT_EMAIL;
    const subject = `[${ticketNumber}] ${sanitizeForEmailSubject(dto.subject)}`;
    const html = `
      <p><strong>Ticket:</strong> ${escapeForEmail(ticketNumber)}</p>
      <p><strong>Topic:</strong> ${escapeForEmail(dto.subject)}</p>
      <p><strong>From:</strong> ${escapeForEmail(dto.name)} (${escapeForEmail(dto.email)})</p>
      <p><strong>Message:</strong></p>
      <p>${escapeForEmail(dto.message).replace(/\n/g, '<br>')}</p>
    `;

    try {
      await this.resend.emails.send({
        from: process.env.RESEND_FROM ?? 'UMovingU <info@umovingu.io>',
        to: [to],
        replyTo: dto.email,
        subject,
        html,
      });
    } catch (err) {
      this.logger.error(`Failed to send contact notification email for ${ticketNumber}`, err);
    }
  }
}
