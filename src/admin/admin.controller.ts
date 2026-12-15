import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Ip,
  Logger,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiHeader, ApiParam, ApiQuery } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AdminService } from './admin.service';
import { assertAdminAccess } from '../common/admin-guard';

// Deliberately separate from MaintenanceModule (excluded from production
// builds — see app.module.ts's PROD_BUILD comment): that module holds
// genuinely destructive bulk-wipe endpoints (delete ALL passports/
// properties) that must never be reachable in prod. Deleting specific,
// named accounts by email is a much narrower, safe-by-construction action
// (same x-admin-secret guard) that's still needed in prod — RDS sits in a
// private subnet with no other way to remove a test/scratch account.
//
// Security/launch review finding #8: this was one shared static secret
// with no network restriction or per-operator identity. Full SSO behind
// MFA is a separate product decision (which provider, who counts as an
// "admin") still outside what this module can do alone — but it's now
// also gated by an IP allowlist when ADMIN_IP_ALLOWLIST is set (see
// common/admin-guard.ts), on top of every call being logged (who
// attempted it, from where, success or not) and the tighter rate limit
// below, so a leaked or guessed secret can't be hammered silently, at
// volume, or from anywhere on the internet once that's configured.
@Throttle({ default: { limit: 20, ttl: 60_000 } })
@Controller('admin')
export class AdminController {
  private readonly logger = new Logger(AdminController.name);

  constructor(private readonly adminService: AdminService) {}

  private guard(secret: string | undefined, ip: string, route: string) {
    assertAdminAccess({ secret, ip, route: `admin:${route}`, logger: this.logger });
  }

  /** Read-only: find accounts whose email contains any of the given
   * comma-separated substrings — for reviewing a bulk delete before running
   * it (query: ?contains=foo,bar) */
  @Get('users/search')
  @ApiOperation({ summary: 'Search accounts by email substring (admin)', description: 'Read-only: finds accounts whose email contains any of the given comma-separated substrings, for reviewing before a bulk delete.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'contains', description: 'Comma-separated substrings to match against email addresses' })
  @ApiResponse({ status: 200, description: 'Matching accounts. Not paginated - returns every match.', schema: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, email: { type: 'string' }, firstName: { type: 'string', nullable: true }, lastName: { type: 'string', nullable: true }, isVerified: { type: 'boolean' }, createdAt: { type: 'string', format: 'date-time' } } } } })
  @ApiResponse({ status: 400, description: "contains is missing or empty after trimming/splitting." })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async searchUsers(
    @Headers('x-admin-secret') secret: string,
    @Query('contains') contains: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'GET /admin/users/search');
    const substrings = (contains ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (substrings.length === 0) {
      throw new BadRequestException('contains must be a non-empty comma-separated list');
    }
    return this.adminService.findUsersByEmailContains(substrings);
  }

  /** Delete one or more user accounts by email (body: { emails: string[] }) */
  @Delete('users')
  @ApiOperation({ summary: 'Delete accounts by email (admin)', description: 'Permanently deletes one or more user accounts by email address, cascading to all data they own.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiBody({ schema: { type: 'object', required: ['emails'], properties: { emails: { type: 'array', items: { type: 'string' }, description: 'Email addresses of the accounts to permanently delete.' } } } })
  @ApiResponse({ status: 200, description: 'Which emails were deleted vs. not found.', schema: { type: 'object', properties: { deleted: { type: 'array', items: { type: 'string' } }, notFound: { type: 'array', items: { type: 'string' } } } } })
  @ApiResponse({ status: 400, description: 'emails is missing or not a non-empty array.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async deleteUsers(
    @Headers('x-admin-secret') secret: string,
    @Body('emails') emails: string[],
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'DELETE /admin/users');
    if (!Array.isArray(emails) || emails.length === 0) {
      throw new BadRequestException('emails must be a non-empty array');
    }
    return this.adminService.deleteUsersByEmail(emails);
  }

  /** Delete every passport owned by one account, without deleting the
   * account itself (query: ?dryRun=true default) */
  @Delete('users/:email/passports')
  @ApiOperation({ summary: 'Delete all passports owned by one account (admin)', description: 'Permanently deletes every Passport owned by the given email, cascading to its sections/tasks/questions/answers - the account itself is kept. ?dryRun=true (default) only reports what would be deleted.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiParam({ name: 'email', description: 'Email of the account whose owned passports should be deleted' })
  @ApiQuery({ name: 'dryRun', required: false, description: 'Defaults to true (report only). Pass false to actually delete.' })
  @ApiResponse({ status: 200, description: 'Passports deleted (or that would be deleted, in dry-run).', schema: { type: 'object', properties: { dryRun: { type: 'boolean' }, email: { type: 'string' }, passportCount: { type: 'number' }, passportIds: { type: 'array', items: { type: 'string' } } } } })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @ApiResponse({ status: 404, description: 'No account with this email.' })
  @HttpCode(HttpStatus.OK)
  async deleteUserPassports(
    @Headers('x-admin-secret') secret: string,
    @Param('email') email: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'DELETE /admin/users/:email/passports');
    return this.adminService.deleteUserPassportsByEmail(email, dryRun !== 'false');
  }

  /** Read-only: every saved answer to one QuestionTemplate, across every
   * passport - for reviewing before a type/shape migration (e.g. RADIO to
   * MULTIPART) that needs to carry existing answers forward correctly. */
  @Get('question-templates/:id/answers')
  @ApiOperation({ summary: 'List every saved answer to one QuestionTemplate (admin)', description: 'Read-only. For reviewing existing answer shapes before a type/structure migration.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiParam({ name: 'id', description: 'QuestionTemplate id' })
  @ApiResponse({ status: 200, description: 'Every PassportQuestion/QuestionAnswer pair for this template.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async listQuestionTemplateAnswers(
    @Headers('x-admin-secret') secret: string,
    @Param('id') id: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'GET /admin/question-templates/:id/answers');
    return this.adminService.listQuestionTemplateAnswers(id);
  }

  /** Read-only: list every Passport tied to a property - owner, type,
   * status, and who collaborates/has buyer access on it - so a "why does
   * this still show up" report can be traced to the exact row and
   * relationship before deciding what to delete. */
  @Get('properties/:propertyId/passports')
  @ApiOperation({ summary: 'List passports on a property, with owner/collaborator/buyer-access detail (admin)', description: 'Read-only. Shows every Passport for this property plus who owns it, who collaborates on it, and who holds buyer access - for tracing why a property still appears for an account after a passport/ownership cleanup.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiParam({ name: 'propertyId', description: 'Property id' })
  @ApiResponse({ status: 200, description: 'Passports on this property with related-account detail.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async listPropertyPassports(
    @Headers('x-admin-secret') secret: string,
    @Param('propertyId') propertyId: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'GET /admin/properties/:propertyId/passports');
    return this.adminService.listPropertyPassports(propertyId);
  }

  /** Read-only: list an account's OwnershipVerification rows, optionally
   * narrowed to one property — these are independent of Passport (no
   * cascade), so deleting a user's passports above does NOT remove them,
   * and a VERIFIED row keeps the property showing as claimed. */
  @Get('users/:email/ownership-verifications')
  @ApiOperation({ summary: "List an account's ownership-verification rows (admin)", description: 'Read-only. OwnershipVerification rows are independent of Passport (no FK cascade), so a VERIFIED row can outlive a deleted passport and keep a property showing as claimed for that user/property pair.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiParam({ name: 'email', description: 'Account email' })
  @ApiQuery({ name: 'propertyId', required: false, description: 'Narrow to one property' })
  @ApiResponse({ status: 200, description: 'Matching OwnershipVerification rows.', schema: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, propertyId: { type: 'string' }, status: { type: 'string' }, passportId: { type: 'string', nullable: true }, verifiedAt: { type: 'string', nullable: true } } } } })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @ApiResponse({ status: 404, description: 'No account with this email.' })
  @HttpCode(HttpStatus.OK)
  async listUserOwnershipVerifications(
    @Headers('x-admin-secret') secret: string,
    @Param('email') email: string,
    @Query('propertyId') propertyId: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'GET /admin/users/:email/ownership-verifications');
    return this.adminService.listUserOwnershipVerifications(email, propertyId);
  }

  /** Delete an account's OwnershipVerification rows, optionally narrowed to
   * one property — undoes the claimed/verified state left behind after
   * deleting a user's passports (query: ?dryRun=true default) */
  @Delete('users/:email/ownership-verifications')
  @ApiOperation({ summary: "Delete an account's ownership-verification rows (admin)", description: 'Permanently deletes OwnershipVerification rows for this account (optionally narrowed to one property). ?dryRun=true (default) only reports what would be deleted.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiParam({ name: 'email', description: 'Account email' })
  @ApiQuery({ name: 'propertyId', required: false, description: 'Narrow to one property' })
  @ApiQuery({ name: 'dryRun', required: false, description: 'Defaults to true (report only). Pass false to actually delete.' })
  @ApiResponse({ status: 200, description: 'Rows deleted (or that would be deleted, in dry-run).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @ApiResponse({ status: 404, description: 'No account with this email.' })
  @HttpCode(HttpStatus.OK)
  async deleteUserOwnershipVerifications(
    @Headers('x-admin-secret') secret: string,
    @Param('email') email: string,
    @Query('propertyId') propertyId: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'DELETE /admin/users/:email/ownership-verifications');
    return this.adminService.deleteUserOwnershipVerifications(email, propertyId, dryRun !== 'false');
  }

  /** One-off (2026-12-09): fix QuestionTemplate date-picker options whose
   * label promises "year" but whose dateFormat is fullDate/monthYear.
   * ?dryRun=true (default) just reports what would change; ?dryRun=false
   * applies it. Matches by content, not row id - safe on any environment,
   * no-op once applied. */
  @Post('maintenance/fix-year-date-formats')
  @ApiOperation({ summary: 'Fix mistyped year date-picker options (admin, one-off)', description: 'Finds QuestionTemplate options whose label promises a year-only picker but whose dateFormat is fullDate/monthYear, and corrects dateFormat/datePlaceholder to year. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'Every row that matched (or was fixed), with before/after option arrays.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixYearDateFormats(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-year-date-formats');
    const isDryRun = dryRun !== 'false';
    const changes = await this.adminService.fixYearDateFormats(isDryRun);
    return { dryRun: isDryRun, matchCount: changes.length, changes };
  }

  /** One-off (2026-12-10): apply the hand-authored "What is this" helpText
   * library to every QuestionTemplate (top-level/part) missing one.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies.
   * Matches by content, not row id - safe on any environment, no-op once
   * applied. */
  @Post('maintenance/apply-help-text')
  @ApiOperation({ summary: 'Apply "What is this" help text library (admin, one-off)', description: 'Fills in missing QuestionTemplate helpText (top-level and parts) from a hand-authored content library, matched by section/task/scope/title/type. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'How many rows matched, and any that had no matching rule.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async applyHelpTextRules(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/apply-help-text');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.applyHelpTextRules(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10): Searches & Surveys restructure - retire Flood
   * Search (covered by Environmental Search), rename Mining/Local Risk
   * Search to Coal Mining Search, add Chancel Search. Idempotent.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-searches-and-surveys')
  @ApiOperation({ summary: 'Fix Searches & Surveys task list (admin, one-off)', description: 'Retires the redundant Flood Search task, renames Mining/Local Risk Search to Coal Mining Search, and adds a Chancel Search task. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixSearchesAndSurveys(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-searches-and-surveys');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixSearchesAndSurveys(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-15): wires dependsOn onto the 4 Ownership Profile
   * tenure-specific follow-ups that were shown to every seller regardless
   * of tenure. Remove this route + its service method once applied. */
  @Post('maintenance/fix-ownership-profile-tenure-depends-on')
  @ApiOperation({ summary: 'Fix Ownership Profile tenure-question dependsOn gating (admin, one-off)', description: 'Wires dependsOn onto the shared-ownership/lease/commonhold follow-up questions in give_your_home_a_story so they only show for the matching tenure. Idempotent. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixOwnershipProfileTenureDependsOn(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-ownership-profile-tenure-depends-on');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixOwnershipProfileTenureDependsOn(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** Read-only: raw QuestionTemplate rows for a section/task, for reviewing
   * content before writing a one-off fix (the live DB often diverges from
   * prisma/seed.ts after iterative admin-endpoint edits, so this is read
   * fresh rather than assumed from the seed file). */
  @Get('maintenance/question-templates')
  @ApiOperation({ summary: 'List QuestionTemplate rows (admin, read-only)', description: 'Returns raw QuestionTemplate rows for a sectionKey/taskKey, ordered by `order` — for reviewing live content before writing a one-off fix.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'sectionKey', required: true })
  @ApiQuery({ name: 'taskKey', required: false, description: 'Omit to list every task in the section.' })
  @ApiResponse({ status: 200, description: 'Matching QuestionTemplate rows.' })
  @ApiResponse({ status: 400, description: 'sectionKey is missing.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async listQuestionTemplates(
    @Headers('x-admin-secret') secret: string,
    @Query('sectionKey') sectionKey: string,
    @Query('taskKey') taskKey: string | undefined,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'GET /admin/maintenance/question-templates');
    if (!sectionKey) {
      throw new BadRequestException('sectionKey is required');
    }
    return this.adminService.listQuestionTemplates(sectionKey, taskKey);
  }

  /** One-off (2026-12-10): make the "No central heating" checkbox option
   * exclusive of every other option in the same question (can't have both
   * "Mains gas" and "No central heating" selected at once). Idempotent.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-central-heating-exclusive')
  @ApiOperation({ summary: 'Make "No central heating" exclusive (admin, one-off)', description: 'Marks the "No central heating" checkbox option (services/central_heating) as exclusive of every other option in the same question. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'Whether the option was found/already fixed/fixed.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixCentralHeatingExclusive(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-central-heating-exclusive');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixCentralHeatingExclusive(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10): remove duplicate QuestionTemplate rows - the
   * same question seeded twice at the same section/task/order, once as
   * the readiness-tracked original and once as a later "title: /
   * description:" split with no readiness. Idempotent, content-matched.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-duplicate-questions')
  @ApiOperation({ summary: 'Remove duplicate QuestionTemplate rows (admin, one-off)', description: 'Removes QuestionTemplate rows duplicated at the same sectionKey/taskKey/order, matched by exact title/description content. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixDuplicateQuestions(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-duplicate-questions');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixDuplicateQuestions(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10): companion to fix-duplicate-questions for the
   * narrower "same content, different order, both readiness-tracked"
   * duplicate shape. Idempotent, content-matched.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-exact-duplicate-questions')
  @ApiOperation({ summary: 'Remove exact-duplicate QuestionTemplate rows (admin, one-off)', description: 'Removes QuestionTemplate rows with identical title/description/type seeded twice at two different order numbers in the same task. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixExactDuplicateQuestions(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-exact-duplicate-questions');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixExactDuplicateQuestions(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10): clears a stray top-level title on a couple of
   * fixturesAndFittings/outdoor_area MULTIPART rows left over from
   * copy-paste seeding (e.g. a Greenhouse question mistitled "Bedroom 3").
   * Cosmetic only - doesn't change what renders. Idempotent.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-mistitled-questions')
  @ApiOperation({ summary: 'Clear stray MULTIPART titles (admin, one-off)', description: 'Blanks a stray top-level title on a couple of outdoor_area MULTIPART rows left over from copy-paste seeding. Cosmetic only. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixMistitledQuestions(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-mistitled-questions');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixMistitledQuestions(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10, client report): a few RADIO questions carry the
   * TA6 paper-form "Attached / To follow / None" options with no actual
   * upload wired to "Attached" - selecting it just autosaves and advances,
   * with nothing anywhere that asks for the file. Inserts a real UPLOAD
   * question right after each one, shown only when the trigger was
   * answered "attached" (QuestionTemplate.dependsOn), and retrofits it onto
   * every existing passport with the correct skipped state for that
   * passport's own already-saved answer. Idempotent, content-matched.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-attached-without-upload')
  @ApiOperation({ summary: 'Add a real upload question after each "Attached" RADIO (admin, one-off)', description: 'Inserts an UPLOAD QuestionTemplate right after each TA6-style "Attached / To follow / None" RADIO question, wired via dependsOn so it only shows when answered "attached", and retrofits it onto existing passports with the correct skipped state. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixAttachedWithoutUpload(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-attached-without-upload');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixAttachedWithoutUpload(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10, client UX feedback): supersedes
   * fix-attached-without-upload above with an inline shape - converts each
   * trigger RADIO into a MULTIPART with a conditional upload part (shown
   * the instant "attached" is picked, no navigating away first), matching
   * vacant_possession::3's existing correctly-built pattern. Carries
   * forward any already-saved answer and removes the separate sibling
   * question it replaces. Idempotent, content-matched.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/convert-attached-to-inline-upload')
  @ApiOperation({ summary: 'Convert "Attached" RADIO questions to an inline conditional-upload MULTIPART (admin, one-off)', description: 'Converts each trigger RADIO into a MULTIPART with the original choice as part 1 and a conditional upload part 2 (shown only when answered "attached"), carrying forward any existing answer and removing the separate sibling question fix-attached-without-upload added. Idempotent - safe to re-run. Defaults to a dry run.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async convertAttachedToInlineUpload(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/convert-attached-to-inline-upload');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.convertAttachedToInlineUpload(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** One-off (2026-12-10): fixturesAndFittings/curtains_and_curtain_rails
   * asks each room's Included/Excluded/None gate twice (standalone RADIO +
   * embedded again inside its own price/photo follow-up MULTIPART, whose
   * other parts aren't conditioned on it at all). Strips the embedded
   * duplicate, wires the follow-up's dependsOn to the standalone gate, and
   * gives every row in the task a unique sequential order (7 of them
   * currently collide at order=1). Idempotent, content-matched.
   * ?dryRun=true (default) reports what would change; ?dryRun=false applies. */
  @Post('maintenance/fix-curtains-room-structure')
  @ApiOperation({ summary: 'Fix curtains_and_curtain_rails room gate/follow-up structure (admin, one-off)', description: "Strips the embedded duplicate room gate from each price/photo follow-up MULTIPART, wires dependsOn to the standalone gate so the follow-up only shows when the room's curtains are included/excluded (not when marked none), and fixes the order-1 collisions across 7 rows. Idempotent - safe to re-run. Defaults to a dry run." })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiQuery({ name: 'dryRun', required: false, description: "'false' to apply; any other value (or omitted) only reports what would change." })
  @ApiResponse({ status: 200, description: 'The list of actions taken (or that would be taken).' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async fixCurtainsRoomStructure(
    @Headers('x-admin-secret') secret: string,
    @Query('dryRun') dryRun: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'POST /admin/maintenance/fix-curtains-room-structure');
    const isDryRun = dryRun !== 'false';
    const result = await this.adminService.fixCurtainsRoomStructure(isDryRun);
    return { dryRun: isDryRun, ...result };
  }

  /** Read-only: every FounderNumber row, for reviewing before a one-off
   * sequence reset. */
  @Get('founder-numbers')
  @ApiOperation({ summary: 'List Founder Numbers (admin)', description: 'Read-only: every FounderNumber row (certificate number, owning user email, passport id, assigned-at), for reviewing before a one-off sequence reset.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiResponse({ status: 200, description: 'All Founder Number rows. Not paginated - returns every row.', schema: { type: 'array', items: { type: 'object', properties: { number: { type: 'integer' }, userEmail: { type: 'string' }, passportId: { type: 'string' }, assignedAt: { type: 'string', format: 'date-time' } } } } })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @HttpCode(HttpStatus.OK)
  async listFounderNumbers(
    @Headers('x-admin-secret') secret: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'GET /admin/founder-numbers');
    return this.adminService.listFounderNumbers();
  }

  /** One-off: wipe FounderNumber and restart its sequence at `restartAt`
   * (body: { restartAt: number, confirm: 'RESET-FOUNDER-SEQ' }). Meant to be
   * called once, right after the founder-number model moved to one-per-
   * claimed-property, to line the launch sequence up on both databases. */
  @Delete('founder-numbers')
  @ApiOperation({ summary: 'Reset the Founder Number sequence (admin, one-off)', description: "Wipes every FounderNumber row and restarts the database-native sequence at restartAt. Meant to be called once, to line up the launch sequence across databases. Requires confirm === 'RESET-FOUNDER-SEQ'." })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiBody({ schema: { type: 'object', required: ['restartAt', 'confirm'], properties: { restartAt: { type: 'integer', description: 'Value the sequence should restart at' }, confirm: { type: 'string', example: 'RESET-FOUNDER-SEQ', description: "Safety confirmation literal - must equal exactly 'RESET-FOUNDER-SEQ' or the reset is rejected." } } } })
  @ApiResponse({ status: 200, description: 'How many rows were wiped and the new sequence start.', schema: { type: 'object', properties: { deletedRows: { type: 'integer' }, sequenceRestartedAt: { type: 'integer' } } } })
  @ApiResponse({ status: 400, description: 'restartAt is not a positive integer.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @ApiResponse({ status: 500, description: "confirm did not equal 'RESET-FOUNDER-SEQ' - currently surfaces as a generic server error rather than a 400, since the service throws a plain Error here rather than a BadRequestException." })
  @HttpCode(HttpStatus.OK)
  async resetFounderNumbers(
    @Headers('x-admin-secret') secret: string,
    @Body('restartAt') restartAt: number,
    @Body('confirm') confirm: string,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, 'DELETE /admin/founder-numbers');
    if (!Number.isInteger(restartAt) || restartAt <= 0) {
      throw new BadRequestException('restartAt must be a positive integer');
    }
    return this.adminService.resetFounderNumberSequence(restartAt, confirm);
  }

  /** Grant or revoke the isAdmin flag on one account by email (body:
   * { isAdmin: boolean }). The only way any account ever becomes an
   * admin — there is no self-service path. Used to gate endpoints that
   * need a real per-operator identity on top of the shared admin secret
   * (security review 2026-09-22, M6), e.g. buyer-profile's KYC review
   * queue. */
  @Post('users/:email/admin-role')
  @ApiOperation({ summary: 'Grant or revoke admin role (admin)', description: 'Sets the isAdmin flag on one account by email. The only way any account ever becomes an admin — there is no self-service path.' })
  @ApiHeader({ name: 'x-admin-secret', description: 'Shared admin secret' })
  @ApiParam({ name: 'email', description: 'Email address of the account to update' })
  @ApiResponse({ status: 200, description: 'The updated admin flag.', schema: { type: 'object', properties: { email: { type: 'string' }, isAdmin: { type: 'boolean' } } } })
  @ApiResponse({ status: 400, description: 'isAdmin is missing or not a boolean.' })
  @ApiResponse({ status: 403, description: 'x-admin-secret is missing or incorrect.' })
  @ApiResponse({ status: 404, description: 'No account exists for that email.' })
  @HttpCode(HttpStatus.OK)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['isAdmin'],
      properties: {
        isAdmin: { type: 'boolean', description: 'true to grant admin role, false to revoke it.' },
      },
    },
  })
  async setAdminRole(
    @Headers('x-admin-secret') secret: string,
    @Param('email') email: string,
    @Body('isAdmin') isAdmin: boolean,
    @Ip() ip: string,
  ) {
    this.guard(secret, ip, `POST /admin/users/${email}/admin-role`);
    if (typeof isAdmin !== 'boolean') {
      throw new BadRequestException('isAdmin must be a boolean');
    }
    return this.adminService.setAdminRole(email, isAdmin);
  }
}
