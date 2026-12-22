import { Public } from '../../common/auth/public.decorator';
import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import {
  ADMIN_READ_THROTTLE,
  CATALOG_READ_THROTTLE,
} from '../../common/throttling/throttle-profiles';
import { ThrottleHemaMedals } from '../../common/throttling/throttle-hema-medals';
import { getIdentity } from '../../common/auth/identity';
import { hasPlatformTier, isPlatformStaff } from '../../common/auth/platform-role';
import { PlatformRoleGuard } from '../admin/guards/platform-role.guard';
import { PlatformRole } from '../admin/guards/platform-role.decorator';
import { SupabaseService } from '../supabase/supabase.service';
import { NO_UPLOAD, readUpload, type UploadLimit } from '../../common/read-upload';
import { FIGHTER_PHOTO_UPLOAD, FightersService, type FighterPhotoUpload } from './fighters.service';
import { MedalProposalsService } from './medal-proposals.service';
import { FighterMergeService } from './merge.service';
import {
  CreateFighterDto,
  CreateGlobalPersonDto,
  FighterCareerQueryDto,
  FighterQueryDto,
  GlobalPersonQueryDto,
  ImportCommitDto,
  LinkEnrollmentDto,
  MergeFightersDto,
  PublicFighterQueryDto,
  PromoteFighterDto,
  UpdateMyFighterProfileDto,
  UpdateFighterDto,
  UpdateGlobalPersonDto,
} from './dto/fighters.dto';
import { getActorId } from '../../common/auth/actor';
import { QueryValue, queryFlag, queryText, queryWholeNumber } from '../../common/query-value';
import { requireRequestUserId } from '../../common/auth/request-user';
import { assertCanManageWorkshopEnrollment } from '../../common/auth/workshop-authz';
import { OrganizationsService } from '../organizations/organizations.service';

/** Extract claimed user ID from Supabase JWT in request. */
async function getClaimedUserId(req: FastifyRequest, supabase: SupabaseService): Promise<string> {
  const authHeader = req.headers['authorization'];
  const cookies = (req as FastifyRequest & { cookies?: Record<string, string> }).cookies;
  const token = authHeader?.startsWith('Bearer ')
    ? authHeader.slice(7)
    : cookies?.['sb-access-token'];

  if (!token) throw new UnauthorizedException('Authentication required');

  const user = await supabase.getAuthUser(token);
  if (!user) throw new UnauthorizedException('Invalid token');
  return user.id;
}

@ApiTags('fighters')
@Controller('fighters')
export class FightersController {
  constructor(
    private readonly fighters: FightersService,
    private readonly fighterMerge: FighterMergeService,
    private readonly supabase: SupabaseService,
    private readonly medalProposals: MedalProposalsService,
  ) {}

  /**
   * GET /api/v1/fighters?q=...&club=...
   *
   * Any signed-in personal account (operator ruling 99): signed out is a 401, an
   * Event staff login or a guest token a 403. The reachable filter and the privacy
   * map apply in the service, and a profile known only through entries hidden from
   * the public is left out (ruling 174) — except for a platform admin (174a).
   */
  @Get()
  @ApiOperation({ summary: 'List fighters (signed-in people search)' })
  async list(@Query() query: FighterQueryDto, @Req() req: FastifyRequest) {
    const identity = getIdentity(req);
    if (identity.kind === 'anonymous') {
      throw new UnauthorizedException('Authentication required');
    }
    if (identity.kind !== 'claimed') {
      throw new ForbiddenException('A personal account is required');
    }
    // The merge tool's bar (ruling 174a): a platform admin still finds every profile.
    const everyProfile = await hasPlatformTier(this.supabase, identity.userId, 'platform_admin');
    return this.fighters.list(query, { everyProfile });
  }

  /**
   * GET /api/v1/fighters/public?q=&country=&weapon=&sort=&dir=&limit=&offset=
   *
   * The anonymous fighter directory behind /fighters. Deliberately NOT the route
   * above: that one is a signed-in people search over every global person, and
   * this one returns only people who claimed their account and are listed. Two
   * audiences, two projections — the same split as /organizations/public.
   *
   * Declared ABOVE @Get(':slug/matches') on purpose. Nest matches in declaration
   * order, so a later position would let 'public' be swallowed as a :slug.
   */
  @Public()
  @Get('public')
  @Throttle(CATALOG_READ_THROTTLE)
  @ApiOperation({ summary: 'Public fighter directory (anonymous, searchable)' })
  async listPublicDirectory(@Query() query: PublicFighterQueryDto) {
    return this.fighters.listPublicDirectory(query);
  }

  /** GET /api/v1/fighters/me/profile */
  @Get('me/profile')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the claimed user Fighter profile' })
  async myProfile(@Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.getMyProfile(userId);
  }

  /** PATCH /api/v1/fighters/me/profile */
  @Patch('me/profile')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update the claimed user Fighter profile' })
  async updateMyProfile(@Body() dto: UpdateMyFighterProfileDto, @Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.updateMyProfile(userId, dto);
  }

  /** POST /api/v1/fighters/me/photo — upload the claimed user's profile photo. */
  @Post('me/photo')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } },
  })
  @ApiOperation({ summary: 'Upload the claimed user Fighter profile photo' })
  async uploadMyPhoto(@Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    const file: FighterPhotoUpload = (await readUpload(req, FIGHTER_PHOTO_UPLOAD)) ?? NO_UPLOAD;
    return this.fighters.uploadMyPhoto(userId, file);
  }

  /** DELETE /api/v1/fighters/me/photo — clear the claimed user's profile photo. */
  @Delete('me/photo')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Remove the claimed user Fighter profile photo' })
  async removeMyPhoto(@Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.removeMyPhoto(userId);
  }

  /** GET /api/v1/fighters/me/dashboard */
  @Get('me/dashboard')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the claimed user Fighter dashboard' })
  async myDashboard(@Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.getMyDashboard(userId);
  }

  /** GET /api/v1/fighters/me/referee-stats */
  @Get('me/referee-stats')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Get the claimed user referee statistics' })
  async myRefereeStats(@Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.getMyRefereeStats(userId);
  }

  /**
   * GET /api/v1/fighters/me/hema-ratings/medal-proposals
   *
   * Reads the page of the number on the caller's own profile, never one the request names, and
   * writes nothing.
   */
  @Get('me/hema-ratings/medal-proposals')
  @ThrottleHemaMedals()
  @ApiBearerAuth()
  @ApiOperation({ summary: "List the medals the claimed user's HEMA Ratings page shows" })
  async myMedalProposals(@Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.medalProposals.forUser(userId);
  }

  @Get('merge/audit-log')
  @Throttle(ADMIN_READ_THROTTLE)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @ApiOperation({ summary: 'List recent fighter merge audit entries (super admin)' })
  async mergeAuditLog() {
    return this.fighterMerge.listMergeAudits();
  }

  /** GET /api/v1/fighters/:slug/matches?limit=20&offset=0&eventId=&year= */
  @Public()
  @Get(':slug/matches')
  @ApiOperation({ summary: 'Get paginated match history for a fighter (public)' })
  async listMatches(
    @Param('slug') slug: string,
    @Query('limit', QueryValue(queryWholeNumber)) limit?: string,
    @Query('offset', QueryValue(queryWholeNumber)) offset?: string,
    @Query('eventId', QueryValue(queryText(200))) eventId?: string,
    @Query('year', QueryValue(queryWholeNumber)) year?: string,
  ) {
    const parsedLimit = Math.min(Math.max(1, Number(limit) || 20), 100);
    const parsedOffset = Math.max(0, Number(offset) || 0);
    return this.fighters.listMatchesPaginated(slug, {
      limit: parsedLimit,
      offset: parsedOffset,
      eventId: eventId || undefined,
      year: year ? Number(year) : undefined,
    });
  }

  /** GET /api/v1/fighters/:slug */
  @Public()
  @Get(':slug/career')
  @ApiOperation({ summary: 'Get public Fighter career history and statistics' })
  async career(@Param('slug') slug: string, @Query() query: FighterCareerQueryDto) {
    return this.fighters.getCareerBySlug(slug, query);
  }

  /** GET /api/v1/fighters/:slug/referee-stats */
  @Public()
  @Get(':slug/referee-stats')
  @ApiOperation({ summary: 'Get public Fighter referee statistics' })
  async refereeStats(@Param('slug') slug: string) {
    return this.fighters.getRefereeStatsBySlug(slug);
  }

  /** GET /api/v1/fighters/:slug/rating-history */
  @Public()
  @Get(':slug/rating-history')
  @ApiOperation({ summary: 'Get public Fighter HEMA rating history (time-series)' })
  async ratingHistory(@Param('slug') slug: string) {
    return this.fighters.getRatingHistoryBySlug(slug);
  }

  /** GET /api/v1/fighters/:slug */
  @Public()
  @Get(':slug')
  @ApiOperation({ summary: 'Get fighter by slug (public)' })
  async getBySlug(@Param('slug') slug: string) {
    return this.fighters.getBySlug(slug);
  }

  /**
   * POST /api/v1/fighters
   *
   * Platform admin (operator rulings 36 and 55). Minting a platform-wide fighter
   * identity from nothing belongs with `merge` and `revert`, not with
   * `PATCH :id` below — that one edits an EXISTING profile whose owner can be
   * named, so it answers to the claimed owner or an organiser instead. No
   * caller sends this today.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiOperation({ summary: 'Create a fighter (super admin)' })
  async create(@Body() dto: CreateFighterDto) {
    return this.fighters.create(dto);
  }

  /** PATCH /api/v1/fighters/:id */
  @Patch(':id')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Update a fighter (organizer+ or claimed owner)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFighterDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.updateAsClaimedUser(id, dto, userId);
  }

  /**
   * POST /api/v1/fighters/:id/promote
   * Promotes a Person to a global Fighter profile.
   * Requires a claimed account whose persons.id matches the Person.
   */
  @Post(':id/promote')
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Promote a Person to global Fighter (claimed user only)' })
  async promote(@Body() dto: PromoteFighterDto, @Req() req: FastifyRequest) {
    const userId = await getClaimedUserId(req, this.supabase);
    return this.fighters.promote(dto, userId);
  }

  /**
   * POST /api/v1/fighters/merge
   * Merge two fighter profiles (super admin only).
   */
  @Post('merge')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiOperation({ summary: 'Merge two fighter profiles (super admin)' })
  async merge(@Body() dto: MergeFightersDto, @Req() req: FastifyRequest) {
    const actorUserId = getActorId(req);
    return this.fighterMerge.merge(dto, actorUserId);
  }

  @Post('merge/:auditLogId/revert')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiOperation({ summary: 'Revert a fighter merge within 30 days (super admin)' })
  async revertMerge(
    @Param('auditLogId', ParseUUIDPipe) auditLogId: string,
    @Req() req: FastifyRequest,
  ) {
    const actorUserId = getActorId(req);
    await this.fighterMerge.revertMerge(auditLogId, actorUserId);
  }
}

@ApiTags('weapons')
@Controller('weapons')
export class WeaponsController {
  constructor(private readonly fighters: FightersService) {}

  /** Public (ruling 99): web-public's Event list and fighter directory call it with no login. */
  @Public()
  @Get()
  @ApiOperation({ summary: 'List controlled weapon catalog entries' })
  @ApiQuery({
    name: 'active',
    required: false,
    description: 'When "true", only return active catalog entries (for pickers).',
  })
  async list(@Query('active', QueryValue(queryFlag)) active?: string) {
    return this.fighters.listWeapons(active === 'true');
  }
}

/** The Global Profiles CSV a platform admin previews (operator ruling, 2026-10-30: 10 MB). */
export const GLOBAL_PERSONS_IMPORT_UPLOAD: UploadLimit = {
  maxBytes: 10 * 1024 * 1024,
  tooLarge: 'Import file exceeds the 10 MB size limit.',
};

@ApiTags('global-persons')
@Controller('global-persons')
export class GlobalPersonsController {
  constructor(
    private readonly fighters: FightersService,
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * GET /api/v1/global-persons?q=...&roles=referee
   *
   * The organiser/admin person picker — NOT a public endpoint, despite what its
   * old summary said. It used to `select('*')` and return the row untouched, so
   * every global person's `email`, `date_of_birth` and `claimed_by_user_id`
   * reached the caller. And because AuthGuard runs in shadow mode by default
   * (`AUTH_GUARD_MODE`, see auth.guard.ts:66-67 — it logs "would-401" and
   * returns true), an undecorated route is NOT actually closed: the whole
   * roster's contact details were readable anonymously.
   *
   * Three layers now, because each alone leaves a hole:
   *  1. Anonymous callers are rejected HERE, from the attached identity, so the
   *     route closes today rather than whenever AUTH_GUARD_MODE flips.
   *  2. Contact PII is projected only for platform staff, so an ordinary signed-in
   *     competitor cannot harvest the roster's email addresses either.
   *  3. Everyone else must hold a role, any role, in at least one organization (operator
   *     ruling 86): a competitor account, a staff login or a guest token is refused.
   */
  @Get()
  @Throttle(CATALOG_READ_THROTTLE)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'List global persons (organizer/admin picker)' })
  async list(@Query() query: GlobalPersonQueryDto, @Req() req: FastifyRequest) {
    const identity = getIdentity(req);
    if (identity.kind === 'anonymous') {
      throw new UnauthorizedException('Authentication required');
    }
    // Only a claimed user can hold a platform role; guest and staff tokens
    // carry no user id to look one up with.
    const platformStaff =
      identity.kind === 'claimed' && (await isPlatformStaff(this.supabase, identity.userId));
    if (!platformStaff) {
      await this.orgs.assertAnyOrgRole(
        identity.kind === 'claimed' ? identity.userId : null,
        'read_only',
      );
    }
    return this.fighters.listGlobalPersons(query, { includeContactPii: platformStaff });
  }

  /**
   * POST /api/v1/global-persons
   *
   * Platform admin: an organiser never creates a cross-event profile by hand
   * (operator ruling 56). Adding a person to a roster mints or links one
   * through `GlobalPersonResolverService`, which is the path that carries the
   * matching tiers; a hand-made profile in someone else's name is the door
   * rulings 35 and 40 closed.
   */
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiOperation({ summary: 'Create an unclaimed global person (super admin)' })
  async create(@Body() dto: CreateGlobalPersonDto) {
    return this.fighters.createGlobalPerson(dto);
  }

  /** PATCH /api/v1/global-persons/:id */
  @Patch(':id')
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiOperation({ summary: 'Update a global person profile (super admin)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateGlobalPersonDto) {
    return this.fighters.updateGlobalPerson(id, dto);
  }

  /**
   * POST /api/v1/global-persons/import/preview
   * Parses the CSV and returns per-row status + duplicate matches + reasons,
   * without writing anything. The admin then sends a JSON decisions array to
   * POST /api/v1/global-persons/import to commit.
   */
  @Post('import/preview')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { file: { type: 'string', format: 'binary' } },
    },
  })
  @ApiOperation({ summary: 'Dry-run a Global Profiles CSV import (super admin)' })
  async previewGlobalPersonsImport(@Req() req: FastifyRequest) {
    // A file too large, or a body cut short, is the reader's refusal, not "no file".
    const buffer = (await readUpload(req, GLOBAL_PERSONS_IMPORT_UPLOAD))?.buffer;

    if (!buffer) {
      return {
        summary: { total: 0, ok: 0, invalid: 0, duplicate: 0 },
        unknownColumns: [],
        rows: [],
      };
    }
    return this.fighters.previewGlobalPersonsImport(buffer);
  }

  /**
   * POST /api/v1/global-persons/import
   * Commits the user's per-row decisions from the preview step. Each
   * decision is { index, action, fields, optional targetGlobalPersonId }.
   */
  @Post('import')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth()
  @UseGuards(PlatformRoleGuard)
  @PlatformRole('platform_admin')
  @ApiOperation({ summary: 'Commit a Global Profiles CSV import (super admin)' })
  async commitGlobalPersonsImport(@Body() dto: ImportCommitDto) {
    return this.fighters.commitGlobalPersonsImport(dto.decisions);
  }

  // (`PATCH :id/roles` and `GET/PATCH :id/referee-profile` were removed — a
  // half-shipped referee-profile editor with zero consumers; role edits flow
  // through the generic `PATCH global-persons/:id` body instead. So was
  // `PATCH :id/link-referee-qualification`, whose only caller sat inside a
  // referees-page block that has been unreachable since migration 0063 made
  // every referee row a profile — operator ruling 37.)

  /**
   * PATCH /api/v1/global-persons/:id/link-workshop-enrollment
   *
   * `workshop_lead` on the enrolment's OWN Event (operator ruling 38). The
   * enrolment id comes from the body, so the Event is resolved from that row
   * rather than named by the caller.
   */
  @Patch(':id/link-workshop-enrollment')
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Link a workshop enrollment to a global person (workshop lead+)' })
  @ApiParam({ name: 'id', type: 'string', format: 'uuid' })
  async linkWorkshopEnrollment(
    @Param('id', ParseUUIDPipe) globalPersonId: string,
    @Body() dto: LinkEnrollmentDto,
    @Req() req: FastifyRequest,
  ) {
    const userId = await requireRequestUserId(req, this.supabase);
    await assertCanManageWorkshopEnrollment(
      { supabase: this.supabase, orgs: this.orgs },
      dto.enrollmentId,
      userId,
    );
    await this.fighters.linkWorkshopEnrollment(dto.enrollmentId, globalPersonId);
    return { linked: true };
  }
}
