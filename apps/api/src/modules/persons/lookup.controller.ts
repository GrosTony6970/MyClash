import { Controller, Get, Param, ParseUUIDPipe, Query, Req } from '@nestjs/common';
import { ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { FastifyRequest } from 'fastify';
import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';
import { sanitizePostgrestFilterValue } from '../../common/postgrest-filter';
import { SupabaseService } from '../supabase/supabase.service';
// Value import, not `import type` — `import type` erases the DI metadata and
// the dependency arrives undefined at runtime.
import { OrganizationsService } from '../organizations/organizations.service';
import { publicReader, readableEvent } from '../../common/auth/competition-visibility';
import { hiddenEntrantIds } from '../../common/auth/hidden-entrants';
import { Public } from '../../common/auth/public.decorator';
import { CsvImportService } from './csv-import.service';
import { publicRolesOf, type PublicPersonRole } from './public-person-roles';
import { databaseFailed } from '../../common/database-failed';

// Query DTO: values arrive as strings. `limit` is kept as a string because the
// handler parses it via parseInt(query.limit, 10); coercing to a number here
// would break that call site.
const lookupQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    limit: z.string().optional(),
  })
  .strict();
class LookupQueryDto extends createZodDto(lookupQuerySchema) {}

export interface LookupResult {
  id: string;
  given_name: string;
  family_name: string;
  club_label: string | null;
  masked_email: string;
  claimed_by_user_id: string | null;
  /**
   * The participant's global identity. Post-the participant-create
   * matcher, every persons row has one; nullable here only for legacy
   * rows that pre-date the change (drained on fresh deploys). Callers
   * that need cross-event identity (referees, ratings) key off this,
   * not on `claimed_by_user_id` (an auth user link, not a global id).
   */
  global_person_id: string | null;
  /**
   * What the person is at this Event, as the public sees it (`publicRolesOf`, the person page's
   * owner too): the People search shows them as badges (operator ruling 2026-10-16).
   */
  roles: PublicPersonRole[];
}

/** A row as the three readers find it, before its roles are read for the whole page at once. */
type LookupRow = Omit<LookupResult, 'roles'>;

// Public person/club lookup used by the public site's search.
@Public()
@ApiTags('persons')
@Controller()
export class LookupController {
  constructor(
    private readonly supabase: SupabaseService,
    private readonly csv: CsvImportService,
    private readonly orgs: OrganizationsService,
  ) {}

  /**
   * GET /api/v1/events/:eventId/persons/lookup?q=...
   *
   * Public fuzzy name search — used by the participant onboarding screen
   * ("type your name to find yourself in the roster").
   *
   * Rate limited: 30 req/min per IP (global throttler override below).
   *
   * Returns max 10 results sorted by similarity desc.
   * Email is always masked.
   */
  @Get('events/:eventId/persons/lookup')
  @Throttle({ global: { limit: 30, ttl: 60_000 } })
  @ApiOperation({ summary: 'Fuzzy person name lookup (public)' })
  @ApiParam({ name: 'eventId', type: 'string', format: 'uuid' })
  @ApiQuery({ name: 'q', type: 'string', description: 'Search query (name)' })
  @ApiQuery({
    name: 'limit',
    type: 'number',
    required: false,
    description: 'Max results (default 10)',
  })
  @ApiResponse({ status: 200, description: 'Matching persons (masked email)' })
  @ApiResponse({ status: 400, description: 'Missing or invalid query' })
  async lookup(
    @Param('eventId', ParseUUIDPipe) eventId: string,
    @Query() query: LookupQueryDto,
    @Req() req: FastifyRequest,
  ): Promise<LookupResult[]> {
    // An empty `q` returns up to 50 participants, so this route is a roster
    // dump by another name. Gated on the event: public once announced, its
    // club and active staff only before that; an unknown Event lists no one.
    const deps = { supabase: this.supabase, orgs: this.orgs };
    const reader = publicReader(req);
    const event = await readableEvent(deps, eventId, reader);
    if (!event) return [];
    // Someone entered only in a draft Tournament is not found (ruling 129). Each read asks for
    // that many more, so the ones left out never take a visible person's place under the limit.
    const hidden = await hiddenEntrantIds(deps, event, reader);
    const q = (query.q ?? '').trim();
    // Empty query = "show me all participants" (used by typeahead on focus).
    // Caller can request up to 50 in that case; with a query we still cap at 10
    // because the trigram RPC isn't useful past the top matches.
    // A limit below one reads as the default: `LIMIT -1` is a database error, not "no one".
    const cap = q ? 10 : 50;
    const asked = parseInt(query.limit ?? '', 10);
    const limit = Math.min(asked > 0 ? asked : cap, cap);
    const rows = q
      ? await this.searchByName(eventId, q, limit + hidden.size)
      : await this.listAllParticipants(eventId, limit + hidden.size);
    const shown = rows.filter((row) => !hidden.has(row.id)).slice(0, limit);
    const roles = await publicRolesOf(deps, event, shown, reader);
    return shown.map((row) => ({ ...row, roles: roles.get(row.id) ?? [] }));
  }

  /** The Event's people whose name is closest to `q`, best first. */
  private async searchByName(eventId: string, q: string, limit: number): Promise<LookupRow[]> {
    // Call the lookup_persons Postgres function (defined in 0003_lookup_functions.sql)
    const { data, error } = await this.supabase.service.rpc('lookup_persons', {
      p_event_id: eventId,
      p_query: q,
      p_limit: limit,
      p_threshold: 0.3,
    });

    if (error) {
      // Graceful fallback: if the function doesn't exist yet (pre-migration),
      // fall back to a simple ilike search
      return this.fallbackSearch(eventId, q, limit);
    }

    const rpcRows = data as Array<{
      id: string;
      given_name: string;
      family_name: string;
      club_label: string | null;
      masked_email: string;
    }>;

    // The lookup_persons RPC does not project claimed_by_user_id or
    // global_person_id. Fetch both in a single supplemental query.
    const ids = rpcRows.map((r) => r.id);
    const metaMap = await this.fetchPersonsMeta(ids);

    return rpcRows.map((row) => {
      const meta = metaMap.get(row.id);
      return {
        id: row.id,
        given_name: row.given_name,
        family_name: row.family_name,
        club_label: row.club_label ?? null,
        masked_email: row.masked_email,
        claimed_by_user_id: meta?.claimed_by_user_id ?? null,
        global_person_id: meta?.global_person_id ?? null,
      };
    });
  }

  /** Fallback when pg_trgm function not yet available (pre-migration). */
  private async fallbackSearch(eventId: string, q: string, limit: number): Promise<LookupRow[]> {
    // Strip PostgREST `.or()` meta-characters before interpolation — same
    // injection risk as the global fighter search.
    const safe = sanitizePostgrestFilterValue(q);
    if (!safe) return [];
    const { data, error } = await this.supabase.service
      .from('persons')
      .select(
        'id, given_name, family_name, email, claimed_by_user_id, global_person_id, clubs(name)',
      )
      .eq('event_id', eventId)
      .or(`given_name.ilike.%${safe}%,family_name.ilike.%${safe}%`)
      .limit(limit);
    // A 5xx: a failed read is not "no one of that name".
    if (error) throw new Error(`persons read failed: ${error.message}`);

    return (data ?? []).map((p) => {
      const row = p as unknown as {
        id: string;
        given_name: string;
        family_name: string;
        email: string | null;
        claimed_by_user_id: string | null;
        global_person_id: string | null;
        clubs: { name: string } | null;
      };
      return {
        id: row.id,
        given_name: row.given_name,
        family_name: row.family_name,
        club_label: row.clubs?.name ?? null,
        masked_email: this.csv.maskEmail(row.email),
        claimed_by_user_id: row.claimed_by_user_id ?? null,
        global_person_id: row.global_person_id ?? null,
      };
    });
  }

  /**
   * Fetches claimed_by_user_id + global_person_id for a list of
   * persons.id values. Returns a Map keyed by person id.
   * Gracefully returns an empty map on error (non-fatal for the lookup).
   */
  private async fetchPersonsMeta(
    ids: string[],
  ): Promise<Map<string, { claimed_by_user_id: string | null; global_person_id: string | null }>> {
    if (ids.length === 0) return new Map();

    const { data, error } = await this.supabase.service
      .from('persons')
      .select('id, claimed_by_user_id, global_person_id')
      .in('id', ids);
    if (error) throw databaseFailed('the read of persons', error);

    const map = new Map<
      string,
      { claimed_by_user_id: string | null; global_person_id: string | null }
    >();
    for (const row of data ?? []) {
      const r = row as {
        id: string;
        claimed_by_user_id: string | null;
        global_person_id: string | null;
      };
      map.set(r.id, {
        claimed_by_user_id: r.claimed_by_user_id ?? null,
        global_person_id: r.global_person_id ?? null,
      });
    }
    return map;
  }

  /**
   * Returns up to `limit` participants for the event, sorted by family then
   * given name. Used by typeahead inputs that want to show options on focus
   * before the user has typed anything.
   */
  private async listAllParticipants(eventId: string, limit: number): Promise<LookupRow[]> {
    const { data, error } = await this.supabase.service
      .from('persons')
      .select(
        'id, given_name, family_name, email, claimed_by_user_id, global_person_id, clubs(name)',
      )
      .eq('event_id', eventId)
      .order('family_name', { ascending: true })
      .order('given_name', { ascending: true })
      .limit(limit);
    // A 5xx: a failed read is not "no participant".
    if (error) throw new Error(`persons read failed: ${error.message}`);

    return (data ?? []).map((p) => {
      const row = p as unknown as {
        id: string;
        given_name: string;
        family_name: string;
        email: string | null;
        claimed_by_user_id: string | null;
        global_person_id: string | null;
        clubs: { name: string } | null;
      };
      return {
        id: row.id,
        given_name: row.given_name,
        family_name: row.family_name,
        club_label: row.clubs?.name ?? null,
        masked_email: this.csv.maskEmail(row.email),
        claimed_by_user_id: row.claimed_by_user_id ?? null,
        global_person_id: row.global_person_id ?? null,
      };
    });
  }
}
