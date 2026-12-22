/**
 * exports.controller.ts — T-1004
 *
 * GET /api/v1/events/:eventId/exports/hema-ratings.zip     — HEMA Ratings submission bundle
 * GET /api/v1/events/:eventId/exports/hema-ratings/preview — its pre-flight check
 * GET /api/v1/events/:eventId/exports/full.csv             — all matches + exchanges
 * GET /api/v1/events/:eventId/exports/full.json            — full event JSON
 */

import {
  BadRequestException,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { isPlatformStaff } from '../../common/auth/platform-role';
import { ANONYMOUS_USER_ID, resolveRequestUserId } from '../../common/auth/request-user';
import { CsvDownloadQueryDto, csvDownload } from '../../common/csv-download';
import { QueryValue, queryText, queryUuid } from '../../common/query-value';
import { readUpload } from '../../common/read-upload';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { ARCHIVE_UPLOAD } from './archive-file';
import { ArchiveService } from './archive.service';
import { ARCHIVE_INCLUDES, type ArchiveInclude } from './archive.types';
import { ExportsService } from './exports.service';

@ApiTags('exports')
@Controller()
export class ExportsController {
  constructor(
    private readonly exports: ExportsService,
    private readonly supabase: SupabaseService,
    private readonly archives: ArchiveService,
    private readonly orgs: OrganizationsService,
  ) {}

  // ── HEMA Ratings: submission bundle ───────────────────────────────────────

  @Get('events/:eventId/exports/hema-ratings.zip')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'HEMA Ratings submission bundle (fighters + clubs + tournaments)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async hemaRatingsZip(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    // This bundle contains event roster data, so it is organizer-only.
    const userId = await resolveRequestUserId(req, this.supabase);
    await this.archives.assertEventAdmin(eventId, userId);
    const { filename, buffer } = await this.exports.generateHemaRatingsZip(eventId);
    void reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${filename}"`)
      .send(buffer);
  }

  @Get('events/:eventId/exports/hema-ratings/preview')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Pre-flight check for the HEMA Ratings submission bundle' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async hemaRatingsPreview(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await this.archives.assertEventAdmin(eventId, userId);
    return this.exports.previewHemaRatingsSubmission(eventId);
  }

  // ── Full CSV export ───────────────────────────────────────────────────────

  @Get('events/:eventId/exports/full.csv')
  @ApiOperation({ summary: 'Full event CSV export (all matches + exchanges)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async fullCsv(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query() query: CsvDownloadQueryDto,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await this.archives.assertEventAdmin(eventId, userId);
    const rows = await this.exports.generateFullCsvRows(eventId);
    sendCsv(reply, 'exchanges.csv', csvDownload(rows, query));
  }

  // ── Full JSON export ──────────────────────────────────────────────────────

  @Get('events/:eventId/exports/full.json')
  @ApiOperation({ summary: 'Full event JSON export (round-trippable)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  async fullJson(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    await this.archives.assertEventAdmin(eventId, userId);
    const data = await this.exports.generateEventJson(eventId);
    void reply
      .header('Content-Type', 'application/json; charset=utf-8')
      .header('Content-Disposition', 'attachment; filename="event.json"')
      .send(JSON.stringify(data, null, 2));
  }

  @Get('events/:eventId/archive')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Organizer event archive export' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'format', enum: ['zip', 'json'], required: false })
  @ApiQuery({ name: 'include', enum: ['structure', 'scoring'], required: false })
  async eventArchive(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query('format', QueryValue(z.enum(['zip', 'json']))) format: 'zip' | 'json' = 'zip',
    @Query('include', QueryValue(z.enum(ARCHIVE_INCLUDES)))
    include: ArchiveInclude = 'scoring',
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    const archive = await this.archives.generateEventArchive(eventId, userId, {
      include: normalizeInclude(include),
    });
    await this.sendArchive(reply, archive.source.eventSlug, normalizeFormat(format), archive);
  }

  @Get('tournaments/:tournamentId/archive')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Organizer tournament archive export' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'format', enum: ['zip', 'json'], required: false })
  @ApiQuery({ name: 'include', enum: ['structure', 'scoring'], required: false })
  async tournamentArchive(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query('format', QueryValue(z.enum(['zip', 'json']))) format: 'zip' | 'json' = 'zip',
    @Query('include', QueryValue(z.enum(ARCHIVE_INCLUDES)))
    include: ArchiveInclude = 'scoring',
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    const archive = await this.archives.generateTournamentArchive(tournamentId, userId, {
      include: normalizeInclude(include),
    });
    await this.sendArchive(
      reply,
      archive.source.tournamentSlug ?? archive.source.eventSlug,
      normalizeFormat(format),
      archive,
    );
  }

  @Get('tournaments/:tournamentId/exports/matches.csv')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tournament match report CSV export' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async tournamentMatchesCsv(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query() query: CsvDownloadQueryDto,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    const reports = await this.archives.generateTournamentReportRows(tournamentId, userId);
    sendCsv(reply, 'matches.csv', csvDownload(reports.matches, query));
  }

  @Get('tournaments/:tournamentId/exports/exchanges.csv')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tournament exchange report CSV export' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async tournamentExchangesCsv(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query() query: CsvDownloadQueryDto,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    const reports = await this.archives.generateTournamentReportRows(tournamentId, userId);
    sendCsv(reply, 'exchanges.csv', csvDownload(reports.exchanges, query));
  }

  @Get('tournaments/:tournamentId/exports/rankings.csv')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Tournament ranking report CSV export' })
  @ApiParam({ name: 'tournamentId', type: 'string', format: 'uuid' })
  async tournamentRankingsCsv(
    @Param('tournamentId', ParseUUIDPipe) tournamentId: string,
    @Query() query: CsvDownloadQueryDto,
    @Req() req: FastifyRequest,
    @Res() reply: FastifyReply,
  ) {
    const userId = await resolveRequestUserId(req, this.supabase);
    const reports = await this.archives.generateTournamentReportRows(tournamentId, userId);
    sendCsv(reply, 'rankings.csv', csvDownload(reports.rankings, query));
  }

  @Post('archive/restore-preview')
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Validate an organizer archive before restore' })
  async restorePreview(@Req() req: FastifyRequest) {
    const userId = await this.mayRestore(req);
    const buffer = await readUploadedArchive(req);
    return this.archives.previewRestore(buffer, userId);
  }

  @Post('archive/restore')
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Restore an organizer archive as a new copy' })
  async restoreArchive(
    @Req() req: FastifyRequest,
    // The upload is multipart and its fields are not attached to the body, so the options travel
    // in the query string (use-archive-restore.ts). A body here was always empty.
    @Query('targetOrganizationId', QueryValue(queryUuid)) targetOrganizationId?: string,
    @Query('targetEventId', QueryValue(queryUuid)) targetEventId?: string,
    @Query('confirmation', QueryValue(queryText(200))) confirmation?: string,
  ) {
    const userId = await this.mayRestore(req);
    const buffer = await readUploadedArchive(req);
    return this.archives.restoreArchiveCopy(buffer, userId, {
      targetOrganizationId,
      targetEventId,
      confirmation,
    });
  }

  /**
   * Ruling 87, for both archive routes: signed in, and an admin of some organization or platform
   * staff — decided before the upload is read. The restore then checks the target club itself.
   */
  private async mayRestore(req: FastifyRequest): Promise<string> {
    const userId = await resolveRequestUserId(req, this.supabase);
    if (userId === ANONYMOUS_USER_ID) throw new UnauthorizedException('Authentication required');
    if (!(await isPlatformStaff(this.supabase, userId))) {
      await this.orgs.assertAnyOrgRole(userId, 'admin');
    }
    return userId;
  }

  private async sendArchive(
    reply: FastifyReply,
    basename: string,
    format: 'zip' | 'json',
    archive: Awaited<ReturnType<ArchiveService['generateEventArchive']>>,
  ): Promise<void> {
    const safeName = basename.replace(/[^a-zA-Z0-9-]+/g, '-');
    if (format === 'json') {
      void reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${safeName}.archive.json"`)
        .send(this.archives.archiveToJsonBuffer(archive));
      return;
    }
    const zip = await this.archives.archiveToZipBuffer(archive);
    void reply
      .header('Content-Type', 'application/zip')
      .header('Content-Disposition', `attachment; filename="${safeName}.archive.zip"`)
      .send(zip);
  }
}

function sendCsv(reply: FastifyReply, filename: string, text: string): void {
  void reply
    .header('Content-Type', 'text/csv; charset=utf-8')
    .header('Content-Disposition', `attachment; filename="${filename}"`)
    .send(text);
}

/** The archive's name is checked before a byte of it is read. */
async function readUploadedArchive(req: FastifyRequest): Promise<Buffer> {
  const data = await readUpload(req, ARCHIVE_UPLOAD, ({ filename }) => {
    if (!filename.endsWith('.json') && !filename.endsWith('.zip')) {
      throw new BadRequestException('Archive upload must be a .json or .zip file.');
    }
  });
  if (!data) throw new BadRequestException('No archive file uploaded.');
  return data.buffer;
}

function normalizeInclude(value: string): ArchiveInclude {
  if (value === 'structure' || value === 'scoring') return value;
  throw new BadRequestException('include must be structure or scoring.');
}

function normalizeFormat(value: string): 'zip' | 'json' {
  if (value === 'zip' || value === 'json') return value;
  throw new BadRequestException('format must be zip or json.');
}
