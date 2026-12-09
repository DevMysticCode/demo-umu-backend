import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { purgeUserFiles } from '../common/purge-user-files';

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
}
