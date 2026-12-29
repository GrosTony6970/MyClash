import { createHash } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  entrantKindRefusal,
  isTeamTournamentLeague,
  teamTournamentLeague,
} from '../../common/entrant-kind-refusal';
import type { UploadLimit } from '../../common/read-upload';
import { storageFailed } from '../../common/storage-answer';
import { ensurePublicBucket } from '../../common/storage-bucket';
import {
  asEventKind,
  countsTowardStats,
  escapeHtml,
  leagueGroupName,
  slugFromName,
} from '@myclash/types';
import { storedKind } from '../events/tournament-kind';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import { hasPlatformTier } from '../../common/auth/platform-role';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import {
  type LeagueRankingRow,
  type LeagueScoringConfig,
  type LeagueTournamentContribution,
  type TournamentContributionInput,
  normalizeScoringConfig,
} from '@myclash/rules/results';
import { LeagueScoringService } from './league-scoring.service';
import { toRankingPayload, toTournamentResultPayload } from './league-replace-payloads';
import { withFighterSlugs } from './standings-fighter-slug';
import {
  aggregateClubStandings,
  attachDecidingTiebreaks,
  computeLeagueFreshness,
  groupKey,
  leagueSettingsKey,
  type LeagueFreshnessReport,
  type LinkedTournamentChange,
} from '@myclash/rules/results';
// Value import (NOT `import type`) — DI-injected, so the runtime needs the
// class metadata preserved.
import { TournamentPlacementService } from '../tournament-placement/tournament-placement.service';
import type {
  AddLeagueOrganizationRoleDto,
  AddLeagueUserRoleDto,
  CreateLeagueDto,
  UpdateLeagueDto,
} from './dto/leagues.dto';
import {
  databaseFailed,
  reportDatabaseFault,
  isUniqueViolation,
} from '../../common/database-failed';

type Row = Record<string, unknown>;

/** The tables `listRows` reads; a closed list, so its log line may name one. */
type ListedTable =
  'league_user_roles' | 'organization_members' | 'league_groups' | 'league_organization_roles';

const LEAGUE_LOGO_BUCKET = 'event-assets';
const LEAGUE_LOGO_MAX_BYTES = 10 * 1024 * 1024;
/** The League logo, read under it (`read-upload.ts`). */
export const LEAGUE_LOGO_UPLOAD: UploadLimit = {
  maxBytes: LEAGUE_LOGO_MAX_BYTES,
  tooLarge: 'Logo upload exceeds the 10 MB size limit.',
};
const ALLOWED_LEAGUE_LOGO_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface LeagueLogoUpload {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

/**
 * Lift `events(organization_id, event_kind)` onto the tournament row itself.
 *
 * One owner, because the row is now read from two places: singly by
 * `getTournamentWithEvent`, and in bulk by `recomputeForEvent`. Everything
 * downstream reads the flat shape, so the two must agree.
 */
function flattenTournamentEvent(row: Row): Row {
  const events = (row as Row & { events?: Row | null }).events ?? null;
  return {
    ...row,
    organization_id: events?.['organization_id'],
    event_kind: asEventKind(events?.['event_kind']),
  };
}

/**
 * Can this Tournament row, its Event embed kept, give a League points? The one owner: a recompute
 * scores by it, dates the links by it, and the freshness badge reads it.
 *
 * Only STANDARD events contribute to a league — test events are dry runs and club events are
 * internal activity. Nor does a draft Tournament, or one of a draft Event, until it is published
 * (ruling 178). A row read without either status counts as hidden.
 */
function feedsLeague(tournament: unknown): boolean {
  const event = (tournament as { events?: Row | null } | null)?.events;
  return (
    countsTowardStats(asEventKind(event?.['event_kind'])) && isPublicTournamentEmbed(tournament)
  );
}

/** `league_tournament_links.settings_key` (0367): a short name for the settings of a RESOLVED config. */
export function settingsKeyOf(config: LeagueScoringConfig): string {
  return createHash('sha256').update(leagueSettingsKey(config)).digest('hex');
}

/** The 409 of a request for a Tournament the League already holds: nothing changed. */
function alreadyInLeague(): ConflictException {
  return new ConflictException({
    reason: 'already_in_league',
    message: 'This tournament is already in the league. Nothing was changed.',
  });
}

/** Published and visible: a league the public pages show (ruling 88). */
export function isPublicLeague(league: Row): boolean {
  return league['public_visibility'] === true && league['status'] === 'published';
}

/** Two groups of a League cannot have one name (0048): said as such, not as a database refusal. */
function groupWriteRefusal(error: { code?: string; message: string }, name: unknown): Error {
  if (isUniqueViolation(error))
    return new ConflictException(`This league already has a group named "${String(name)}"`);
  return databaseFailed('the write of league_groups', error);
}

/** The pool group a link was filed under, from the `league_groups(name)` embed. */
function linkGroupName(link: Row): string | null {
  return (link['league_groups'] as { name?: string } | null)?.name ?? null;
}

/**
 * How many linked tournaments a recompute scores at once.
 *
 * Bounded rather than a bare `Promise.all`: each one costs roughly fifteen
 * PostgREST round trips, so a twenty-link event would open three hundred
 * requests at the same moment. Exported so a test can assert the bound it
 * actually runs under instead of restating the number.
 */
export const RECOMPUTE_LINK_CONCURRENCY = 4;

/**
 * Run `task` over every item, at most `limit` at a time.
 *
 * Workers pull from a shared queue rather than taking a fixed slice, so one slow
 * tournament does not hold its whole slice behind it. `shift()` returning
 * undefined is the real end condition — the queue is what runs out.
 */
async function mapWithLimit<T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<void> {
  const queue = [...items];
  const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      await task(item);
    }
  });
  await Promise.all(workers);
}

/**
 * Does a public league page name this approved link? Only when its Tournament is public: a draft,
 * or any Tournament of a draft or test Event, counts nowhere, for everyone (ruling 163).
 */
function isPublicLink(link: { tournaments?: unknown }): boolean {
  return isPublicTournamentEmbed(link.tournaments);
}

/** Who reads the standings: the public league page, or the league admin's own page. */
type StandingsReader = 'public' | 'league admin';

/** The public links of a links read. A failed read is a 5xx, never a league with no links. */
function publicLinks<Link extends { tournaments?: unknown }>(read: {
  data: unknown;
  error: { message: string } | null;
}): Link[] {
  if (read.error) throw new Error(`league links read failed: ${read.error.message}`);
  return ((read.data ?? []) as Link[]).filter(isPublicLink);
}

@Injectable()
export class LeaguesService {
  private readonly logger = new Logger(LeaguesService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly orgs: OrganizationsService,
    private readonly scoring: LeagueScoringService,
    // Optional so existing unit tests that construct LeaguesService with three
    // args (none of which exercise recompute) keep working; provided by
    // LeaguesModule in production. Recompute contributes nothing without it.
    private readonly placement?: TournamentPlacementService,
  ) {}

  async listPublic(seasonYear?: number) {
    let q = this.supabase.service
      .from('leagues')
      .select('*')
      .eq('public_visibility', true)
      .eq('status', 'published')
      .order('season_year', { ascending: false });
    if (seasonYear) q = q.eq('season_year', seasonYear) as typeof q;
    const { data, error } = await q;
    if (error) throw databaseFailed('the read of leagues', error);
    return this.enrichPublicLeaguesWithGroups((data ?? []) as Row[]);
  }

  /**
   * Project per-league counts + a groups breakdown onto every public
   * league row so the home page Leagues tab can render its summary
   * table in one round-trip:
   *   - event_count       → distinct event ids reached via approved
   *                         tournament-links
   *   - tournament_count  → total approved tournament-links
   *   - groups            → [{ id, name, tournament_count }] for each
   *                         league_groups row, with each group's
   *                         approved-link count attached
   * Two parallel batch SELECTs (groups, approved links with their
   * Tournament's statuses; only public Tournaments count, ruling 163).
   * Aggregation happens in TS to stay
   * away from PostgREST aggregation quirks. Mirrors the admin-side
   * enrichLeaguesWithCounts pattern but trades fighter_count for
   * the groups breakdown.
   */
  private async enrichPublicLeaguesWithGroups(leagues: Row[]): Promise<Row[]> {
    if (leagues.length === 0) return leagues;
    const leagueIds = leagues.map((l) => String(l['id']));
    const [groupsRes, linksRes] = await Promise.all([
      this.supabase.service
        .from('league_groups')
        .select('id, league_id, name')
        .in('league_id', leagueIds)
        .order('sort_order', { ascending: true }),
      this.supabase.service
        .from('league_tournament_links')
        .select('league_id, group_id, tournaments(event_id, status, events(status, event_kind))')
        .in('league_id', leagueIds)
        .eq('status', 'approved'),
    ]);
    if (groupsRes.error) throw databaseFailed('the read of league_groups', groupsRes.error);

    type GroupRow = { id: string; league_id: string; name: string };
    type LinkRow = {
      league_id: string;
      group_id: string | null;
      tournaments?: { event_id: string | null } | null;
    };

    // group_id → tournament_count
    const tournamentCountByGroup = new Map<string, number>();
    const tournamentCountByLeague = new Map<string, number>();
    const eventsPerLeague = new Map<string, Set<string>>();
    for (const link of publicLinks<LinkRow>(linksRes)) {
      tournamentCountByLeague.set(
        link.league_id,
        (tournamentCountByLeague.get(link.league_id) ?? 0) + 1,
      );
      if (link.group_id) {
        tournamentCountByGroup.set(
          link.group_id,
          (tournamentCountByGroup.get(link.group_id) ?? 0) + 1,
        );
      }
      const eventId = link.tournaments?.event_id;
      if (eventId) {
        if (!eventsPerLeague.has(link.league_id)) eventsPerLeague.set(link.league_id, new Set());
        eventsPerLeague.get(link.league_id)!.add(eventId);
      }
    }

    // league_id → ordered groups list with per-group tournament_count
    const groupsByLeague = new Map<
      string,
      Array<{ id: string; name: string; tournament_count: number }>
    >();
    for (const g of (groupsRes.data ?? []) as GroupRow[]) {
      if (!groupsByLeague.has(g.league_id)) groupsByLeague.set(g.league_id, []);
      groupsByLeague.get(g.league_id)!.push({
        id: g.id,
        name: g.name,
        tournament_count: tournamentCountByGroup.get(g.id) ?? 0,
      });
    }

    return leagues.map((row) => {
      const id = String(row['id']);
      return {
        ...row,
        event_count: eventsPerLeague.get(id)?.size ?? 0,
        tournament_count: tournamentCountByLeague.get(id) ?? 0,
        groups: groupsByLeague.get(id) ?? [],
      };
    });
  }

  /**
   * Leagues an organizer can request to attach a tournament to: every public
   * league; a draft only for its managers (operator ruling 72) and for an
   * admin of a club holding any role in it (ruling 76), whose Leagues tab
   * shows it already. A public league's row is public anyway (listPublic).
   * The attach POST still enforces league + org permissions on its side.
   */
  async listAttachable(userId: string) {
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .in('status', ['draft', 'published'])
      .order('season_year', { ascending: false });
    if (error) throw databaseFailed('the read of leagues', error);
    const rows = (data ?? []) as Row[];
    const clubLeagues = await this.leaguesOfClubsAdminedBy(userId);
    const shown = await Promise.all(
      rows.map(async (row) => {
        const leagueId = String(row['id']);
        return (
          isPublicLeague(row) || clubLeagues.has(leagueId) || this.canManageLeague(leagueId, userId)
        );
      }),
    );
    return rows.filter((_, index) => shown[index]);
  }

  async getPublicBySlug(slug: string) {
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .eq('slug', slug)
      .eq('status', 'published')
      .eq('public_visibility', true)
      .maybeSingle();
    if (error) throw databaseFailed('the read of leagues', error);
    if (!data) throw new NotFoundException(`League ${slug} not found`);
    return data;
  }

  /**
   * The Leagues this account manages. `console`: the platform console's list, a read every tier of the
   * platform team has; the personal page lists all of them to those who can manage all of them.
   */
  async listManageable(userId: string, { console = false } = {}) {
    if (
      await hasPlatformTier(this.supabase, userId, console ? 'platform_viewer' : 'platform_admin')
    ) {
      const { data, error } = await this.supabase.service
        .from('leagues')
        .select('*')
        .order('season_year', { ascending: false });
      if (error) throw databaseFailed('the read of leagues', error);
      const enriched = await this.enrichLeaguesWithCounts((data ?? []) as Row[]);
      return enriched.map((league) => ({
        ...league,
        access: { direct_role: null, organizations: [], super_admin: true },
      }));
    }

    const [userRoles, orgMemberships] = await Promise.all([
      this.listRows('league_user_roles', 'user_id', userId),
      this.listRows('organization_members', 'user_id', userId),
    ]);
    const leagueIds = new Set(userRoles.map((row) => String(row['league_id'])));
    // Why each league is listed, so the personal workspace can badge a direct
    // grant apart from one inherited through an organization. The nav entry is
    // gated on direct grants only while this list is the full union, and the
    // badge is what keeps that difference legible rather than looking like a bug.
    const directRoleByLeague = new Map<string, string>();
    for (const row of userRoles) {
      directRoleByLeague.set(String(row['league_id']), String(row['role']));
    }
    const orgIds = orgMemberships
      .filter((row) => ['admin', 'owner'].includes(String(row['role'])))
      .map((row) => String(row['organization_id']));
    const orgRolesByLeague = new Map<string, Array<{ id: string; name: string; role: string }>>();
    if (orgIds.length > 0) {
      const { data, error } = await this.supabase.service
        .from('league_organization_roles')
        .select('league_id, organization_id, role')
        .in('organization_id', orgIds)
        .in('role', ['admin', 'owner']);
      if (error) throw databaseFailed('the read of league_organization_roles', error);
      const rows = (data ?? []) as Row[];
      for (const row of rows) leagueIds.add(String(row['league_id']));

      // Names, never ids — the cards render "Via {organization}".
      const nameById = new Map<string, string>();
      const referencedOrgIds = [...new Set(rows.map((row) => String(row['organization_id'])))];
      if (referencedOrgIds.length > 0) {
        const { data: orgs, error: orgsError } = await this.supabase.service
          .from('organizations')
          .select('id, name')
          .in('id', referencedOrgIds);
        if (orgsError) throw databaseFailed('the read of organizations', orgsError);
        for (const org of (orgs ?? []) as Row[]) {
          nameById.set(String(org['id']), String(org['name'] ?? ''));
        }
      }
      for (const row of rows) {
        const leagueId = String(row['league_id']);
        const organizationId = String(row['organization_id']);
        const list = orgRolesByLeague.get(leagueId) ?? [];
        list.push({
          id: organizationId,
          name: nameById.get(organizationId) ?? '',
          role: String(row['role']),
        });
        orgRolesByLeague.set(leagueId, list);
      }
    }

    if (leagueIds.size === 0) return [];
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .in('id', [...leagueIds])
      .order('season_year', { ascending: false });
    if (error) throw databaseFailed('the read of leagues', error);
    const enriched = await this.enrichLeaguesWithCounts((data ?? []) as Row[]);
    return enriched.map((league) => {
      const id = String((league as Row)['id']);
      return {
        ...league,
        access: {
          direct_role: directRoleByLeague.get(id) ?? null,
          organizations: orgRolesByLeague.get(id) ?? [],
          super_admin: false,
        },
      };
    });
  }

  /**
   * One league the caller manages. The org workspace historically fetched the
   * whole manageable list and .find()-ed it, purely because this endpoint did
   * not exist; the personal workspace reads it directly instead.
   */
  async getManageable(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .eq('id', leagueId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of leagues', error);
    if (!data) throw new NotFoundException(`League ${leagueId} not found`);
    const [enriched] = await this.enrichLeaguesWithCounts([data as Row]);
    return enriched;
  }

  /**
   * Org-scoped variant of listManageable: leagues a single organization manages
   * (holds an admin/owner role on via league_organization_roles). Backs the
   * organizer workspace "Leagues → Manage" tab. The caller must be an admin/owner
   * of the organization; each returned league carries the org's role on it.
   */
  async listManageableByOrg(organizationId: string, userId: string) {
    await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    const { data: roleRows, error: roleErr } = await this.supabase.service
      .from('league_organization_roles')
      .select('league_id, role')
      .eq('organization_id', organizationId)
      .in('role', ['admin', 'owner']);
    if (roleErr) throw databaseFailed('the read of league_organization_roles', roleErr);
    const roleByLeague = new Map<string, string>();
    for (const row of (roleRows ?? []) as Row[]) {
      roleByLeague.set(String(row['league_id']), String(row['role']));
    }
    if (roleByLeague.size === 0) return [];
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .in('id', [...roleByLeague.keys()])
      .order('season_year', { ascending: false });
    if (error) throw databaseFailed('the read of leagues', error);
    const enriched = await this.enrichLeaguesWithCounts((data ?? []) as Row[]);
    return enriched.map((league) => ({
      ...league,
      org_role: roleByLeague.get(String(league['id'])) ?? null,
    }));
  }

  /**
   * Every league this organization belongs to, at ANY role (member/admin/owner),
   * sourced from league_organization_roles with NO role filter. Backs the
   * organizer workspace "Leagues → Membership" tab so a member-role org — or one
   * added directly by a super-admin with no request row — can still see the
   * leagues it belongs to (the reported gap). The caller must be an admin/owner
   * of the organization; each returned league carries the org's role + join date.
   */
  async listOrganizationMemberships(organizationId: string, userId: string) {
    await this.orgs.assertOrgRole(organizationId, userId, 'admin');
    const { data: roleRows, error: roleErr } = await this.supabase.service
      .from('league_organization_roles')
      .select('league_id, role, created_at')
      .eq('organization_id', organizationId);
    if (roleErr) throw databaseFailed('the read of league_organization_roles', roleErr);
    const roleByLeague = new Map<string, string>();
    const joinedAtByLeague = new Map<string, string>();
    for (const row of (roleRows ?? []) as Row[]) {
      const leagueId = String(row['league_id']);
      roleByLeague.set(leagueId, String(row['role']));
      if (row['created_at'] != null) joinedAtByLeague.set(leagueId, String(row['created_at']));
    }
    if (roleByLeague.size === 0) return [];
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .in('id', [...roleByLeague.keys()])
      .order('season_year', { ascending: false });
    if (error) throw databaseFailed('the read of leagues', error);
    const enriched = await this.enrichLeaguesWithCounts((data ?? []) as Row[]);
    return enriched.map((league) => ({
      ...league,
      org_role: roleByLeague.get(String(league['id'])) ?? null,
      joined_at: joinedAtByLeague.get(String(league['id'])) ?? null,
    }));
  }

  /**
   * Project four per-league counts onto each row so the Ranking tab
   * can render its summary table in a single round-trip:
   *   - group_count       → league_groups rows for this league
   *   - tournament_count  → approved tournament-link rows
   *   - event_count       → distinct event ids the approved tournaments
   *                         belong to
   *   - fighter_count     → distinct fighter ids that appear in
   *                         league_rankings
   * Three parallel batch SELECTs; aggregation happens in TS to avoid
   * PostgREST aggregation quirks.
   */
  private async enrichLeaguesWithCounts(leagues: Row[]): Promise<Row[]> {
    if (leagues.length === 0) return leagues;
    const leagueIds = leagues.map((l) => String(l['id']));
    const [groupsRes, linksRes, rankingsRes] = await Promise.all([
      this.supabase.service.from('league_groups').select('league_id').in('league_id', leagueIds),
      this.supabase.service
        .from('league_tournament_links')
        .select('league_id, tournaments(event_id)')
        .in('league_id', leagueIds)
        .eq('status', 'approved'),
      this.supabase.service
        .from('league_rankings')
        .select('league_id, global_person_id')
        .in('league_id', leagueIds),
    ]);
    const unread = groupsRes.error ?? linksRes.error ?? rankingsRes.error;
    if (unread) throw databaseFailed('the read of what the Leagues hold', unread);

    type LinkRow = {
      league_id: string;
      tournaments?: { event_id: string | null } | { event_id: string | null }[] | null;
    };

    const groupCount = new Map<string, number>();
    for (const row of (groupsRes.data ?? []) as Row[]) {
      const id = String(row['league_id']);
      groupCount.set(id, (groupCount.get(id) ?? 0) + 1);
    }
    const tournamentCount = new Map<string, number>();
    const eventsPerLeague = new Map<string, Set<string>>();
    for (const row of (linksRes.data ?? []) as LinkRow[]) {
      const id = row.league_id;
      tournamentCount.set(id, (tournamentCount.get(id) ?? 0) + 1);
      const embed = row.tournaments;
      const eventId = Array.isArray(embed) ? embed[0]?.event_id : embed?.event_id;
      if (eventId) {
        if (!eventsPerLeague.has(id)) eventsPerLeague.set(id, new Set());
        eventsPerLeague.get(id)!.add(eventId);
      }
    }
    const fightersPerLeague = new Map<string, Set<string>>();
    for (const row of (rankingsRes.data ?? []) as Array<{
      league_id: string;
      global_person_id: string;
    }>) {
      if (!fightersPerLeague.has(row.league_id)) {
        fightersPerLeague.set(row.league_id, new Set());
      }
      fightersPerLeague.get(row.league_id)!.add(row.global_person_id);
    }

    return leagues.map((row) => {
      const id = String(row['id']);
      return {
        ...row,
        group_count: groupCount.get(id) ?? 0,
        tournament_count: tournamentCount.get(id) ?? 0,
        event_count: eventsPerLeague.get(id)?.size ?? 0,
        fighter_count: fightersPerLeague.get(id)?.size ?? 0,
      };
    });
  }

  async create(dto: CreateLeagueDto, userId: string) {
    const isSuperAdmin = await this.isPlatformStaffAdmin(userId);
    if (dto.ownerOrganizationId) {
      if (!isSuperAdmin) {
        await this.orgs.assertOrgRole(dto.ownerOrganizationId, userId, 'admin');
      }
    } else if (!isSuperAdmin) {
      throw new ForbiddenException('Super admin access required');
    }
    const scoringConfig = normalizeScoringConfig(dto);
    const { data, error } = await this.supabase.service
      .from('leagues')
      .insert({
        name: dto.name.trim(),
        slug: dto.slug,
        season_year: dto.seasonYear,
        description: dto.description ?? null,
        logo_url: dto.logoUrl ?? null,
        scoring_system: scoringConfig.scoringSystem,
        scoring_config: scoringConfig,
        created_by_user_id: userId,
      })
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error)) throw new ConflictException('League slug exists');
      throw databaseFailed('the write of leagues', error);
    }
    const leagueId = String((data as Row)['id']);
    const { error: ownerError } = await this.supabase.service
      .from('league_user_roles')
      .upsert({ league_id: leagueId, user_id: userId, role: 'owner' });
    if (ownerError) throw await this.ownerless(leagueId, 'league_user_roles', ownerError);
    if (dto.ownerOrganizationId) {
      const { error: clubError } = await this.supabase.service
        .from('league_organization_roles')
        .upsert({
          league_id: leagueId,
          organization_id: dto.ownerOrganizationId,
          role: 'owner',
        });
      if (clubError) throw await this.ownerless(leagueId, 'league_organization_roles', clubError);
    }
    return data;
  }

  /**
   * A new League whose owner was not written: its own maker may not open it, and it holds its slug for
   * good. It is removed, so a second try finds the slug free, and the failure is the answer.
   */
  private async ownerless(
    leagueId: string,
    table: 'league_user_roles' | 'league_organization_roles',
    failed: { code?: string },
  ): Promise<Error> {
    const { error } = await this.supabase.service.from('leagues').delete().eq('id', leagueId);
    if (error) reportDatabaseFault('the write of leagues', error, 'leagues');
    return databaseFailed(`the write of ${table}`, failed);
  }

  async update(leagueId: string, dto: UpdateLeagueDto, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const updates: Row = { updated_at: new Date().toISOString() };
    if (dto.name !== undefined) updates['name'] = dto.name.trim();
    if (dto.description !== undefined) updates['description'] = dto.description;
    if (dto.logoUrl !== undefined) updates['logo_url'] = dto.logoUrl;
    if (dto.status !== undefined) {
      updates['status'] = dto.status;
      // published <=> publicly visible. Derived here, never accepted from the
      // caller, so no update path can desync the pair that the public reads
      // AND-gate (listPublic / getPublicBySlug / standings).
      updates['public_visibility'] = dto.status === 'published';
    }
    if (dto.scoringConfig !== undefined) {
      const scoringConfig = normalizeScoringConfig(dto.scoringConfig);
      updates['scoring_config'] = scoringConfig;
      updates['scoring_system'] = scoringConfig.scoringSystem;
    }

    const { data, error } = await this.supabase.service
      .from('leagues')
      .update(updates)
      .eq('id', leagueId)
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of leagues', error);
    return data;
  }

  async delete(leagueId: string, userId: string): Promise<void> {
    await this.assertCanManageLeague(leagueId, userId);
    const { error } = await this.supabase.service.from('leagues').delete().eq('id', leagueId);
    if (error) throw databaseFailed('the write of leagues', error);
  }

  async addOrganizationRole(leagueId: string, dto: AddLeagueOrganizationRoleDto, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    // Belt-and-braces: the FE filters the platform org out of the picker, but a
    // bypassed call must still be rejected. The org's `is_platform` flag is
    // the canonical source; we also defend against legacy rows where the flag
    // wasn't backfilled by matching the well-known `myclash-hq` slug.
    const { data: org, error: orgError } = await this.supabase.service
      .from('organizations')
      .select('id, slug, is_platform')
      .eq('id', dto.organizationId)
      .maybeSingle();
    if (orgError) throw databaseFailed('the read of organizations', orgError);
    if (!org) throw new BadRequestException('Organization not found.');
    const platformOrg =
      (org as { is_platform?: boolean; slug?: string }).is_platform === true ||
      (org as { slug?: string }).slug === 'myclash-hq';
    if (platformOrg) {
      throw new BadRequestException(
        'The MyClash platform organisation cannot be added to a league.',
      );
    }

    const { data, error } = await this.supabase.service
      .from('league_organization_roles')
      .upsert({
        league_id: leagueId,
        organization_id: dto.organizationId,
        role: dto.role,
      })
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of league_organization_roles', error);
    return data;
  }

  async addUserRole(leagueId: string, dto: AddLeagueUserRoleDto, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const { data, error } = await this.supabase.service
      .from('league_user_roles')
      .upsert({ league_id: leagueId, user_id: dto.userId, role: dto.role })
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of league_user_roles', error);
    return data;
  }

  // ── Logo upload + delete ────────────────────────────────────────────────────

  async uploadLogo(
    leagueId: string,
    file: LeagueLogoUpload,
    userId: string,
  ): Promise<{ url: string }> {
    await this.assertCanManageLeague(leagueId, userId);

    if (!file.buffer.length) throw new BadRequestException('No logo file uploaded.');
    if (!ALLOWED_LEAGUE_LOGO_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Logo upload must be a PNG, JPEG, or WebP image.');
    }

    await ensurePublicBucket(
      this.supabase.service.storage,
      LEAGUE_LOGO_BUCKET,
      LEAGUE_LOGO_MAX_BYTES,
      ALLOWED_LEAGUE_LOGO_MIME_TYPES,
    );
    const extension = this.extensionFor(file.mimetype);
    const safeBase = file.filename
      .toLowerCase()
      .replace(/\.[^.]+$/u, '')
      .replace(/[^a-z0-9-]+/gu, '-')
      .replace(/^-+|-+$/gu, '')
      .slice(0, 60);
    const path = `leagues/${leagueId}/logo-${Date.now()}-${safeBase || 'image'}.${extension}`;

    const { error } = await this.supabase.service.storage
      .from(LEAGUE_LOGO_BUCKET)
      .upload(path, file.buffer, {
        contentType: file.mimetype,
        upsert: true,
      });
    if (error) throw storageFailed('the upload of a league logo', error);

    const { data } = this.supabase.service.storage.from(LEAGUE_LOGO_BUCKET).getPublicUrl(path);
    const { error: updateError } = await this.supabase.service
      .from('leagues')
      .update({ logo_url: data.publicUrl, updated_at: new Date().toISOString() })
      .eq('id', leagueId);
    if (updateError) throw databaseFailed('the write of leagues', updateError);
    return { url: data.publicUrl };
  }

  async deleteLogo(leagueId: string, userId: string): Promise<{ id: string; logo_url: null }> {
    await this.assertCanManageLeague(leagueId, userId);
    const { data: league, error: lookupError } = await this.supabase.service
      .from('leagues')
      .select('id, logo_url')
      .eq('id', leagueId)
      .maybeSingle();
    if (lookupError) throw databaseFailed('the read of leagues', lookupError);
    if (!league) throw new NotFoundException(`League ${leagueId} not found`);

    const current = (league as { id: string; logo_url: string | null }).logo_url;
    if (!current) return { id: leagueId, logo_url: null };

    const prefix = `leagues/${leagueId}`;
    const bucket = this.supabase.service.storage.from(LEAGUE_LOGO_BUCKET);
    const { data: objects, error: listError } = await bucket.list(prefix);
    if (listError && !/not found/iu.test(listError.message)) {
      throw storageFailed('the list of a league logo folder', listError);
    }
    const keys = (objects ?? [])
      .map((obj) => (obj && typeof obj === 'object' ? (obj as { name?: string }).name : undefined))
      .filter((name): name is string => typeof name === 'string' && name.length > 0)
      .map((name) => `${prefix}/${name}`);
    if (keys.length > 0) {
      const { error: removeError } = await bucket.remove(keys);
      if (removeError) throw storageFailed('the removal of league logo files', removeError);
    }

    const { error: updateError } = await this.supabase.service
      .from('leagues')
      .update({ logo_url: null, updated_at: new Date().toISOString() })
      .eq('id', leagueId);
    if (updateError) throw databaseFailed('the write of leagues', updateError);
    return { id: leagueId, logo_url: null };
  }

  private extensionFor(mimetype: string): 'png' | 'jpg' | 'webp' {
    if (mimetype === 'image/png') return 'png';
    if (mimetype === 'image/webp') return 'webp';
    return 'jpg';
  }

  // ── Assignment list / remove ────────────────────────────────────────────────

  async listUserRoles(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const { data, error } = await this.supabase.service
      .from('league_user_roles')
      .select('user_id, role, created_at')
      .eq('league_id', leagueId)
      .order('created_at', { ascending: true });
    if (error) throw databaseFailed('the read of league_user_roles', error);
    const rows = (data ?? []) as Array<Record<string, unknown>>;

    const out: Array<{
      userId: string;
      role: string;
      displayName: string | null;
      email: string | null;
      organizations: Array<{ id: string; name: string; slug: string; role: string }>;
    }> = [];

    for (const row of rows) {
      const memberUserId = row['user_id'] as string;
      const authRes = await this.supabase.getAuthAdminUser(memberUserId);
      const authUser = authRes.ok && authRes.data ? authRes.data : null;
      const displayName =
        typeof authUser?.user_metadata?.['display_name'] === 'string'
          ? (authUser.user_metadata['display_name'] as string).trim() || null
          : null;
      const email = authUser?.email ?? null;

      const { data: memberships, error: membershipsError } = await this.supabase.service
        .from('organization_members')
        .select('role, organizations(id, name, slug)')
        .eq('user_id', memberUserId);
      if (membershipsError)
        throw databaseFailed('the read of organization_members', membershipsError);
      const orgs = ((memberships ?? []) as Array<Record<string, unknown>>)
        .map((m) => {
          const org = m['organizations'] as { id?: string; name?: string; slug?: string } | null;
          if (!org?.id) return null;
          return {
            id: org.id,
            name: org.name ?? '',
            slug: org.slug ?? '',
            role: (m['role'] as string) ?? '',
          };
        })
        .filter(
          (entry): entry is { id: string; name: string; slug: string; role: string } =>
            entry !== null,
        );

      out.push({
        userId: memberUserId,
        role: (row['role'] as string) ?? 'admin',
        displayName,
        email,
        organizations: orgs,
      });
    }
    return out;
  }

  async removeUserRole(leagueId: string, targetUserId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);

    // The roles tab can remove individual admins but cannot add them — that
    // stays super-admin only — so both of these are unrecoverable through the
    // UI: dropping your own last route in, and draining the league's managers.
    if (
      targetUserId === userId &&
      !(await this.isPlatformStaffAdmin(userId)) &&
      !(await this.hasOrgManagePath(leagueId, userId))
    ) {
      throw new BadRequestException(
        'You cannot remove your own league access. Ask a super admin to do it.',
      );
    }
    if (!(await this.wouldRetainAManager(leagueId, targetUserId))) {
      throw new BadRequestException('A league must keep at least one admin or owner.');
    }

    const { data, error } = await this.supabase.service
      .from('league_user_roles')
      .delete()
      .eq('league_id', leagueId)
      .eq('user_id', targetUserId)
      .select('user_id')
      .maybeSingle();
    if (error) throw databaseFailed('the write of league_user_roles', error);
    if (!data) throw new NotFoundException('League user role not found');
    return { leagueId, userId: targetUserId };
  }

  async listOrganizationRoles(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const { data, error } = await this.supabase.service
      .from('league_organization_roles')
      .select('organization_id, role, created_at, organizations(id, name, slug)')
      .eq('league_id', leagueId)
      .order('created_at', { ascending: true });
    if (error) throw databaseFailed('the read of league_organization_roles', error);
    return ((data ?? []) as Array<Record<string, unknown>>).map((row) => {
      const org = row['organizations'] as { id?: string; name?: string; slug?: string } | null;
      return {
        organizationId: row['organization_id'] as string,
        role: (row['role'] as string) ?? 'member',
        name: org?.name ?? '',
        slug: org?.slug ?? '',
      };
    });
  }

  async removeOrganizationRole(leagueId: string, organizationId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const { data, error } = await this.supabase.service
      .from('league_organization_roles')
      .delete()
      .eq('league_id', leagueId)
      .eq('organization_id', organizationId)
      .select('organization_id')
      .maybeSingle();
    if (error) throw databaseFailed('the write of league_organization_roles', error);
    if (!data) throw new NotFoundException('League organization role not found');
    return { leagueId, organizationId };
  }

  async requestTournamentLink(
    leagueId: string,
    tournamentId: string,
    userId: string,
    groupId?: string | null,
  ) {
    const tournament = await this.getTournamentWithEvent(tournamentId);
    await this.orgs.assertOrgRole(String(tournament['organization_id']), userId, 'admin');
    if (storedKind(tournament['entrant_kind']) === 'team') throw teamTournamentLeague();
    if (groupId) await this.assertGroupBelongsToLeague(groupId, leagueId);
    const askedAt = new Date().toISOString();
    const row = {
      league_id: leagueId,
      tournament_id: tournamentId,
      status: 'requested',
      requested_by_user_id: userId,
      group_id: groupId ?? null,
      // Asked again, the row is the first request's: without this it would wait since then.
      created_at: askedAt,
      updated_at: askedAt,
    };
    // A row nobody can insert, and nobody could ask again before that, is approved, or was made in
    // between: by an approval (still refused), or by another request (asked again).
    const asked =
      (await this.askAgain(row)) ?? (await this.askFirst(row)) ?? (await this.askAgain(row));
    if (!asked) throw alreadyInLeague();
    return asked;
  }

  /**
   * A request over the link there is; null when there is none, or it is approved. An approved link is
   * never put back to "requested": it left the League's list, and its points stayed in the table. The
   * race is an approval landing meanwhile: the write itself holds the status, so nothing read before
   * it can be out of date.
   */
  private async askAgain(row: { league_id: string; tournament_id: string }): Promise<Row | null> {
    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .update(row)
      .eq('league_id', row.league_id)
      .eq('tournament_id', row.tournament_id)
      .neq('status', 'approved')
      .select('*')
      .maybeSingle();
    if (error)
      throw (
        entrantKindRefusal(error) ?? databaseFailed('the write of league_tournament_links', error)
      );
    return data as Row | null;
  }

  /** The first request for a Tournament; null when the League has a link to it already. */
  private async askFirst(row: object): Promise<Row | null> {
    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .insert(row)
      .select('*')
      .single();
    if (error && isUniqueViolation(error)) return null;
    if (error)
      throw (
        entrantKindRefusal(error) ?? databaseFailed('the write of league_tournament_links', error)
      );
    return data as Row;
  }

  async listTournamentLinks(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .select(
        '*, tournaments(id, name, weapon, status, events(id, name, start_date)), league_groups(id, name)',
      )
      .eq('league_id', leagueId)
      .order('created_at', { ascending: false });
    if (error) throw databaseFailed('the read of league_tournament_links', error);
    return data ?? [];
  }

  /**
   * Filtered view of tournament-attach requests for a league. Used by the
   * shared LeagueRequestsPanel rendered in the editor + standalone route.
   * Filters out `'removed'` rows (those are unlinked tournaments, not
   * pending review). When `status` is omitted, returns all non-removed
   * rows so the panel can group by status client-side.
   */
  async listLeagueRequests(
    leagueId: string,
    userId: string,
    status?: 'requested' | 'approved' | 'rejected',
  ) {
    await this.assertCanManageLeague(leagueId, userId);
    let q = this.supabase.service
      .from('league_tournament_links')
      .select(
        '*, tournaments(id, name, weapon, status, events(id, name, start_date, organization_id, organizations(id, name)))',
      )
      .eq('league_id', leagueId)
      .neq('status', 'removed')
      .order('created_at', { ascending: false });
    if (status) q = q.eq('status', status) as typeof q;
    const { data, error } = await q;
    if (error) throw databaseFailed('the read of league_tournament_links', error);
    return data ?? [];
  }

  // ── Groups ────────────────────────────────────────────────────────────────

  /**
   * A league's groups for the attach picker: the attach list's rule (rulings
   * 73, 76) — public, or the caller's club is in it, or the caller manages it.
   * Unlike the list it does not look at `archived`: a member club and the
   * managers still get an archived league's group names.
   */
  async listGroupsToAttach(leagueId: string, userId: string) {
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('status, public_visibility')
      .eq('id', leagueId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of leagues', error);
    if (!data) throw new NotFoundException(`League ${leagueId} not found`);
    if (
      !isPublicLeague(data as Row) &&
      !(await this.leaguesOfClubsAdminedBy(userId)).has(leagueId)
    ) {
      await this.assertCanManageLeague(leagueId, userId);
    }
    return this.listGroups(leagueId);
  }

  /** A league's groups for its manage page: its managers (ruling 73). */
  async listGroupsToManage(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    return this.listGroups(leagueId);
  }

  private async listGroups(leagueId: string) {
    const { data, error } = await this.supabase.service
      .from('league_groups')
      .select('*')
      .eq('league_id', leagueId)
      .order('sort_order', { ascending: true })
      .order('created_at', { ascending: true });
    if (error) throw databaseFailed('the read of league_groups', error);
    return data ?? [];
  }

  async createGroup(leagueId: string, dto: { name: string; sortOrder?: number }, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('Group name is required');
    const { data, error } = await this.supabase.service
      .from('league_groups')
      .insert({
        league_id: leagueId,
        name,
        sort_order: dto.sortOrder ?? 0,
      })
      .select('*')
      .single();
    if (error) throw groupWriteRefusal(error, name);
    return data;
  }

  async updateGroup(groupId: string, dto: { name?: string; sortOrder?: number }, userId: string) {
    const { data: existing, error: readError } = await this.supabase.service
      .from('league_groups')
      .select('league_id')
      .eq('id', groupId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of league_groups', readError);
    if (!existing) throw new NotFoundException(`League group ${groupId} not found`);
    await this.assertCanManageLeague(String((existing as Row)['league_id']), userId);

    const updates: Record<string, unknown> = {};
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      if (!trimmed) throw new BadRequestException('Group name cannot be empty');
      updates['name'] = trimmed;
    }
    if (dto.sortOrder !== undefined) updates['sort_order'] = dto.sortOrder;
    if (Object.keys(updates).length === 0) return existing;

    const { data, error } = await this.supabase.service
      .from('league_groups')
      .update(updates)
      .eq('id', groupId)
      .select('*')
      .single();
    if (error) throw groupWriteRefusal(error, updates['name']);
    // The name of the group is the name of its table (`currentTables`).
    if (updates['name']) await this.rerankUnlessFinalized(String((existing as Row)['league_id']));
    return data;
  }

  async deleteGroup(groupId: string, userId: string) {
    const { data: existing, error: readError } = await this.supabase.service
      .from('league_groups')
      .select('league_id')
      .eq('id', groupId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of league_groups', readError);
    if (!existing) throw new NotFoundException(`League group ${groupId} not found`);
    await this.assertCanManageLeague(String((existing as Row)['league_id']), userId);
    const { error } = await this.supabase.service.from('league_groups').delete().eq('id', groupId);
    if (error) throw databaseFailed('the write of league_groups', error);
    // Links referencing this group automatically have group_id set to NULL
    // by the ON DELETE SET NULL FK: their results change table.
    await this.rerankUnlessFinalized(String((existing as Row)['league_id']));
  }

  private async assertGroupBelongsToLeague(groupId: string, leagueId: string) {
    const { data, error } = await this.supabase.service
      .from('league_groups')
      .select('league_id')
      .eq('id', groupId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of league_groups', error);
    if (!data || String((data as Row)['league_id']) !== leagueId) {
      throw new BadRequestException(`Group ${groupId} does not belong to league ${leagueId}`);
    }
  }

  async reviewTournamentLink(
    linkId: string,
    update: { status?: 'approved' | 'rejected' | 'removed'; groupId?: string | null },
    userId: string,
  ) {
    const { data: link, error: readError } = await this.supabase.service
      .from('league_tournament_links')
      .select('*')
      .eq('id', linkId)
      .maybeSingle();
    if (readError) throw databaseFailed('the read of league_tournament_links', readError);
    if (!link) throw new NotFoundException(`League tournament link ${linkId} not found`);
    const leagueId = String((link as Row)['league_id']);
    await this.assertCanManageLeague(leagueId, userId);
    // A link rejected or removed, its Tournament switched to team since (the link was not live, so
    // 0288 let it), then approved again: refused here, before the write.
    if (update.status === 'approved') {
      await this.assertIndividualTournament(String((link as Row)['tournament_id']));
    }

    const updates: Record<string, unknown> = {
      updated_at: new Date().toISOString(),
    };
    if (update.status !== undefined) {
      updates['status'] = update.status;
      updates['reviewed_by_user_id'] = userId;
      updates['reviewed_at'] = new Date().toISOString();
      // Its points go with it (`dropLinkResults`): approved again, it was not counted yet.
      if (update.status !== 'approved') updates['computed_at'] = null;
    }
    if (update.groupId !== undefined) {
      if (update.groupId !== null) {
        await this.assertGroupBelongsToLeague(update.groupId, leagueId);
      }
      updates['group_id'] = update.groupId;
    }

    // Auto-grant the requesting org a `member` role on the league when
    // the tournament link is approved. The org gains read access to
    // league metadata, private results/rankings, the roster, and the
    // tournament-request history — see migration 0015's RLS rules.
    // Uses `ignoreDuplicates: true` so an org that's already a member /
    // admin / owner keeps its existing (potentially higher) role —
    // re-approval must never demote an admin back to member.
    if (update.status === 'approved') {
      await this.grantClubOf(String((link as Row)['tournament_id'] ?? ''), leagueId);
    }

    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .update(updates)
      .eq('id', linkId)
      .select('*')
      .single();
    if (error)
      throw (
        entrantKindRefusal(error) ?? databaseFailed('the write of league_tournament_links', error)
      );

    if (update.status !== undefined && update.status !== 'approved') {
      await this.dropLinkResults(leagueId, String((link as Row)['tournament_id'] ?? ''));
    } else if (update.groupId !== undefined && (link as Row)['status'] === 'approved') {
      // The Tournament's results move to the table of its new group.
      await this.rerankUnlessFinalized(leagueId);
    }

    return data;
  }

  /**
   * The club of a Tournament being approved becomes a member of the League. A failure is a fault:
   * answered as done, the club never got its access. Called BEFORE the link is approved, when every
   * check has passed: the Requests list shows a link that is still asked for, so its Approve button is
   * there after a reload and a second press runs this again. Left: a link whose own write then fails
   * for good leaves the club a member.
   */
  private async grantClubOf(tournamentId: string, leagueId: string): Promise<void> {
    if (!tournamentId) return;
    const { data: tournament, error } = await this.supabase.service
      .from('tournaments')
      .select('events ( organization_id )')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    const orgId = (tournament as { events?: { organization_id?: string } } | null)?.events
      ?.organization_id;
    if (!orgId) return;
    const { error: grantError } = await this.supabase.service
      .from('league_organization_roles')
      .upsert(
        { league_id: leagueId, organization_id: orgId, role: 'member' },
        { onConflict: 'league_id,organization_id', ignoreDuplicates: true },
      );
    if (grantError) throw databaseFailed('the write of league_organization_roles', grantError);
  }

  /**
   * A link that LEAVES `approved` has to take its contributions with it, whoever moves it: the
   * league manager's review or the organiser's Withdraw / Leave (ruling 888).
   *
   * Nothing else can do it afterwards: `recomputeForEvent` only walks approved links, so the
   * moment the status flips, that tournament can no longer clean up its own
   * `league_tournament_results` rows — and `recomputeLeagueRankings` re-ranks from whatever those
   * rows still hold. Without this, removing an event from a season left every fighter still
   * carrying its points, with no error and nothing on screen to suggest the table had stopped
   * being true.
   *
   * The rows go regardless of the freeze; only the RE-RANK is withheld from a finalized season,
   * whose published table must not move under it. Reopening then recomputes without the removed
   * tournament, which is the right answer. Clearing goes through `replaceTournamentResults` with
   * an empty set rather than a delete of its own: replacing a tournament's rows has one owner,
   * and an empty replacement IS the clearing.
   */
  private async dropLinkResults(leagueId: string, tournamentId: string): Promise<void> {
    await this.replaceTournamentResults(leagueId, tournamentId, []);
    await this.rerankUnlessFinalized(leagueId);
  }

  async removeEventTournamentLinks(
    leagueId: string,
    eventId: string,
    userId: string,
  ): Promise<void> {
    await this.assertCanManageLeague(leagueId, userId);
    const { data: links, error } = await this.supabase.service
      .from('league_tournament_links')
      .select('id, tournaments!inner(event_id)')
      .eq('league_id', leagueId)
      .eq('tournaments.event_id', eventId)
      .neq('status', 'removed');
    if (error) throw databaseFailed('the read of league_tournament_links', error);
    for (const link of (links ?? []) as Row[]) {
      await this.reviewTournamentLink(String(link['id']), { status: 'removed' }, userId);
    }
  }

  // ── Event-side leagues views (organizer surface) ──────────────────────────

  /**
   * Resolve the event's owning org and assert the caller has at least
   * the editor role there. Mirrors the staff module's
   * `assertCanManageEventStaff` pattern — we reuse the canonical
   * org-role hierarchy from OrganizationsService rather than rolling
   * a new one.
   */
  private async assertCanManageEvent(eventId: string, userId: string): Promise<string> {
    const { data: event, error } = await this.supabase.service
      .from('events')
      .select('id, organization_id')
      .eq('id', eventId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of events', error);
    if (!event) throw new NotFoundException(`Event ${eventId} not found`);
    const organizationId = String((event as Row)['organization_id']);
    await this.orgs.assertOrgRole(organizationId, userId, 'editor');
    return organizationId;
  }

  /**
   * Lists every non-removed tournament-attach link for an event,
   * with league + group + tournament joined inline so the organizer-
   * side `/events/:id/leagues` page can render both the "Requests"
   * tab (any status) and the "Memberships" tab (status='approved'
   * filtered client-side) off a single fetch.
   */
  async listEventLeagueAttachments(eventId: string, userId: string) {
    await this.assertCanManageEvent(eventId, userId);
    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .select(
        '*, leagues(id, name, slug, season_year, scoring_system, scoring_config), league_groups(id, name), tournaments!inner(id, name, event_id)',
      )
      .eq('tournaments.event_id', eventId)
      .neq('status', 'removed')
      .order('created_at', { ascending: false });
    if (error) throw databaseFailed('the read of league_tournament_links', error);
    return data ?? [];
  }

  /**
   * Operator self-detach. Flips the link to status='removed' so the
   * organizer can withdraw a pending request or leave an approved
   * attachment without going through the league admin, and takes the
   * tournament's points out of the table as the admin's removal does
   * (`dropLinkResults`, ruling 888). Auth: the
   * link's tournament must belong to the `:eventId` in the URL AND
   * the caller must be at least editor on the event's org.
   *
   * Defence in depth: we resolve the link's tournament → event →
   * org via a single PostgREST join, then assert both that the
   * tournament's event matches the URL's `:eventId` (prevents id
   * substitution) and that the caller can manage that event.
   */
  async selfDetachTournamentLink(eventId: string, linkId: string, userId: string): Promise<void> {
    const { data: link, error } = await this.supabase.service
      .from('league_tournament_links')
      .select(
        'id, league_id, tournament_id, tournaments!inner(id, event_id, events(organization_id))',
      )
      .eq('id', linkId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of league_tournament_links', error);
    if (!link) throw new NotFoundException(`Link ${linkId} not found`);

    const tournament = (link as Row)['tournaments'] as Row | null;
    const linkEventId = tournament ? String(tournament['event_id']) : '';
    if (linkEventId !== eventId) {
      throw new NotFoundException(`Link ${linkId} does not belong to event ${eventId}`);
    }
    const eventRow = tournament ? ((tournament['events'] as Row | null) ?? null) : null;
    const organizationId = eventRow ? String(eventRow['organization_id']) : '';
    await this.orgs.assertOrgRole(organizationId, userId, 'editor');

    const { error: updateErr } = await this.supabase.service
      .from('league_tournament_links')
      .update({
        status: 'removed',
        // Its points go with it: approved again, it was not counted yet.
        computed_at: null,
        reviewed_by_user_id: userId,
        reviewed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq('id', linkId);
    if (updateErr) throw databaseFailed('the write of league_tournament_links', updateErr);

    const row = link as Row;
    await this.dropLinkResults(String(row['league_id']), String(row['tournament_id']));
  }

  /**
   * Every tournament belonging to any of this organization's events, flattened
   * across events. Powers the org-hub "Attach a tournament" picker, which — now
   * that tournament attachment is merged into the org Leagues hub — has no single
   * event context to scope to. Auth: editor+ on the org (mirrors the event-side
   * assertCanManageEvent editor bar). Each row carries its event so the picker
   * can group tournaments by event.
   */
  async listOrganizationTournaments(organizationId: string, userId: string) {
    await this.orgs.assertOrgRole(organizationId, userId, 'editor');
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, weapon, entrant_kind, event_id, events!inner(id, name, organization_id)')
      .eq('events.organization_id', organizationId)
      .order('name', { ascending: true });
    if (error) throw databaseFailed('the read of tournaments', error);
    return ((data ?? []) as Row[]).map((row) => {
      const event = (row['events'] as Row | null) ?? null;
      return {
        id: row['id'],
        name: row['name'],
        weapon: row['weapon'] ?? null,
        // The picker marks a team Tournament and does not offer it: a League takes individual ones.
        entrant_kind: row['entrant_kind'],
        event_id: row['event_id'],
        event_name: event ? event['name'] : null,
      };
    });
  }

  /**
   * Org-scoped variant of listEventLeagueAttachments: every non-removed
   * tournament-attach link whose tournament belongs to one of this org's events,
   * across all events. Powers the org-hub nested "Tournaments attached to this
   * league" section. Pass `leagueId` to lazily fetch a single league's slice on
   * expand. Each row carries tournaments.event_id so the UI can call the
   * event-scoped self-detach route. Auth: editor+ on the org.
   */
  async listOrganizationLeagueAttachments(
    organizationId: string,
    userId: string,
    leagueId?: string,
  ) {
    await this.orgs.assertOrgRole(organizationId, userId, 'editor');
    let query = this.supabase.service
      .from('league_tournament_links')
      .select(
        '*, leagues(id, name, slug, season_year, scoring_system, scoring_config), league_groups(id, name), tournaments!inner(id, name, weapon, event_id, events!inner(id, name, organization_id))',
      )
      .eq('tournaments.events.organization_id', organizationId)
      .neq('status', 'removed');
    if (leagueId) query = query.eq('league_id', leagueId);
    const { data, error } = await query.order('created_at', { ascending: false });
    if (error) throw databaseFailed('the read of league_tournament_links', error);
    return data ?? [];
  }

  /**
   * Public listing of every distinct event whose tournaments have an
   * approved link to the league, for the public league page. A league the
   * public pages do not show answers as an unknown one, with an empty list,
   * and an Event is listed only through a public Tournament: a draft or test
   * Event, and a draft Tournament's, are left out (rulings 88, 97, 163).
   */
  async listLeagueMemberEvents(leagueId: string) {
    if (!(await this.isPublicLeagueId(leagueId))) return [];

    const read = await this.supabase.service
      .from('league_tournament_links')
      .select(
        'status, tournaments!inner(event_id, status, events(id, name, slug, start_date, end_date, status, event_kind, organizations(id, name)))',
      )
      .eq('league_id', leagueId)
      .eq('status', 'approved');

    const byEventId = new Map<
      string,
      {
        id: string;
        name: string;
        slug: string;
        startDate: string;
        endDate: string | null;
        organization: { id: string; name: string };
      }
    >();
    for (const row of publicLinks<Row>(read)) {
      // A public link's Tournament carries its Event: `isPublicLink` checked both statuses.
      const event = (row['tournaments'] as Row)['events'] as Row;
      const eventId = String(event['id']);
      if (byEventId.has(eventId)) continue;
      const org = (event['organizations'] as Row | null) ?? null;
      byEventId.set(eventId, {
        id: eventId,
        name: String(event['name'] ?? ''),
        slug: String(event['slug'] ?? ''),
        startDate: String(event['start_date'] ?? ''),
        endDate: (event['end_date'] as string | null) ?? null,
        organization: {
          id: org ? String(org['id'] ?? '') : '',
          name: org ? String(org['name'] ?? '') : '',
        },
      });
    }
    return Array.from(byEventId.values());
  }

  /** Does this id name a league the public pages show? An unknown id does not. */
  private async isPublicLeagueId(leagueId: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('status, public_visibility')
      .eq('id', leagueId)
      .maybeSingle();
    // A 5xx: a failed read is not an unknown league.
    if (error) throw new Error(`league read failed: ${error.message}`);
    return data !== null && isPublicLeague(data as Row);
  }

  async addTournamentLink(
    leagueId: string,
    tournamentId: string,
    userId: string,
    groupId?: string | null,
  ) {
    await this.assertCanManageLeague(leagueId, userId);
    await this.assertIndividualTournament(tournamentId);
    const resolvedGroupId = groupId ?? (await this.defaultGroupIdFor(leagueId));
    if (resolvedGroupId) await this.assertGroupBelongsToLeague(resolvedGroupId, leagueId);
    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .upsert(
        {
          league_id: leagueId,
          tournament_id: tournamentId,
          status: 'approved',
          // Both columns are required by migration 0015 — `requested_by`
          // is NOT NULL. On an admin direct-link, the admin acts as both
          // requester AND reviewer in one action, so write themselves
          // to both sides. Missing requested_by_user_id was the source
          // of the operator's "violates not-null constraint" 400.
          requested_by_user_id: userId,
          reviewed_by_user_id: userId,
          reviewed_at: new Date().toISOString(),
          group_id: resolvedGroupId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'league_id,tournament_id' },
      )
      .select('*')
      .single();
    if (error)
      throw (
        entrantKindRefusal(error) ?? databaseFailed('the write of league_tournament_links', error)
      );
    return data;
  }

  /**
   * A League takes individual Tournaments only: League points belong to persons (rulings 729,
   * 981). The door's 409, before the write; the database refuses it too (0288).
   */
  private async assertIndividualTournament(tournamentId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('entrant_kind')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    if (storedKind((data as Row)['entrant_kind']) === 'team') throw teamTournamentLeague();
  }

  /**
   * Which group a link with no explicit group belongs to.
   *
   * A link's ranking key is the weapon plus the group NAME, and a missing group
   * slugifies to `unknown` — a bucket of its own. Standings aggregate on
   * `rankingGroupKey:fighterId`, so a league holding both grouped and ungrouped
   * links splits every fighter who appears in both into TWO rows, each carrying
   * half their season, both on the table at different ranks. Nothing errors.
   *
   * So a group-less link resolves rather than defaulting to null:
   *   - no groups at all  → null, and no split is possible;
   *   - exactly one group → that group, which is the only answer that can be
   *     meant, and is what the bulk event-link endpoint used to miss;
   *   - several groups    → refuse, because the caller has to say which.
   */
  private async defaultGroupIdFor(leagueId: string): Promise<string | null> {
    const groups = await this.listRows('league_groups', 'league_id', leagueId);
    if (groups.length === 0) return null;
    if (groups.length === 1) return String(groups[0]!['id']);
    throw new BadRequestException(
      'This league has several groups — say which one the tournament belongs to.',
    );
  }

  /**
   * Links every individual Tournament of the Event, and answers the team ones it skipped. A team
   * one in the Event's list is left out before the door.
   *
   * THE RACE: an organiser switches an empty Tournament to team while this loop runs. If the switch
   * lands after the list was read, the door refuses the link (its own read of the kind, or 0288's
   * trigger when the switch lands between that read and the write). Either answers the 409
   * `team_tournament_league`: that Tournament is skipped like a team one, and the loop links the
   * rest. If the link lands first, the switch is refused instead (`league_link_blocks_team`). Any
   * other error still stops the loop, with the links before it written.
   */
  async addEventTournamentLinks(
    leagueId: string,
    eventId: string,
    userId: string,
    groupId?: string | null,
  ): Promise<{ skipped: Array<{ id: string; name: string }> }> {
    await this.assertCanManageLeague(leagueId, userId);
    const { data: tournaments, error } = await this.supabase.service
      .from('tournaments')
      .select('id, name, entrant_kind')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of tournaments', error);
    const skipped: Array<{ id: string; name: string }> = [];
    for (const t of (tournaments ?? []) as Row[]) {
      const tournament = { id: String(t['id']), name: String(t['name']) };
      if (storedKind(t['entrant_kind']) === 'team') {
        skipped.push(tournament);
        continue;
      }
      try {
        // Passes the group through — omitting it is what made every bulk-linked
        // tournament land in the `unknown` bucket beside the grouped ones.
        await this.addTournamentLink(leagueId, tournament.id, userId, groupId);
      } catch (error) {
        if (!isTeamTournamentLeague(error)) throw error;
        skipped.push(tournament);
      }
    }
    return { skipped };
  }

  async recomputeForEvent(eventId: string, userId?: string) {
    if (userId) {
      const { data: event, error } = await this.supabase.service
        .from('events')
        .select('organization_id')
        .eq('id', eventId)
        .maybeSingle();
      if (error) throw databaseFailed('the read of events', error);
      if (!event) throw new NotFoundException(`Event ${eventId} not found`);
      await this.orgs.assertOrgRole(String((event as Row)['organization_id']), userId, 'admin');
    }

    const began = new Date().toISOString();
    const tournamentsById = await this.listEventTournaments(eventId);
    if (tournamentsById.size === 0) return { eventId, recomputedLeagues: [] };
    const work = await this.planLinkWork(eventId, tournamentsById);

    // Links are scored concurrently. They are independent: each one replaces the
    // rows for its own (league, tournament) pair, so two links of the same
    // league never touch the same rows. The ranking pass below stays sequential
    // and runs only once everything it reads has been written.
    //
    // Built from `work` rather than filled as each link finishes: completion
    // order under concurrency is not stable, and this map decides both the order
    // of the ranking pass and the order of the ids in the response. It also
    // carries the config forward so the ranking pass never looks one up again.
    const affected = new Map(work.map((item) => [item.leagueId, item.config]));
    await mapWithLimit(work, RECOMPUTE_LINK_CONCURRENCY, (item) =>
      this.recomputeLink(item.leagueId, item.tournament, item.groupName, item.config),
    );

    for (const [leagueId, config] of affected) {
      await this.rankLeagueFromResults(leagueId, config);
      const read = work.filter((item) => item.leagueId === leagueId);
      const tournaments = read.map((item) => item.tournament);
      await this.markComputed(leagueId, tournaments, began, config);
    }

    return { eventId, recomputedLeagues: [...affected.keys()] };
  }

  /**
   * Every tournament of an event, keyed by id, with the event embed already
   * flattened onto each row.
   *
   * One read for the whole event. The per-link work used to re-read one
   * tournament at a time through `getTournamentWithEvent`, which is why this
   * selects the same columns that method does.
   */
  private async listEventTournaments(eventId: string): Promise<Map<string, Row>> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('*, events(organization_id, event_kind, status)')
      .eq('event_id', eventId);
    if (error) throw databaseFailed('the read of tournaments', error);
    return new Map(
      ((data ?? []) as Row[]).map((row) => [String(row['id']), flattenTournamentEvent(row)]),
    );
  }

  /**
   * What each approved link needs, gathered before any of the work runs.
   *
   * The scoring config is resolved ONCE per League here and carried on every
   * item, including into the ranking pass. It used to be resolved inside the
   * link loop AND again inside `recomputeLeagueRankings`, so a League linked to
   * four tournaments of one event resolved the same config five times.
   */
  private async planLinkWork(
    eventId: string,
    tournamentsById: Map<string, Row>,
  ): Promise<
    Array<{
      leagueId: string;
      tournament: Row;
      groupName: string | null;
      config: LeagueScoringConfig;
    }>
  > {
    // `league_groups(name)` rides along so the per-link group lookup disappears:
    // links.group_id references league_groups(id) (migration 0048).
    const { data: links, error } = await this.supabase.service
      .from('league_tournament_links')
      .select('*, leagues(*), league_groups(name)')
      .in('tournament_id', [...tournamentsById.keys()])
      .eq('status', 'approved');
    if (error) throw databaseFailed('the read of league_tournament_links', error);

    const configByLeague = new Map<string, LeagueScoringConfig>();
    const work = [];
    for (const link of (links ?? []) as Row[]) {
      const league = link['leagues'] as Row | null;
      // Freeze: a finalized season's standings must not move as late linked
      // events tick over, so skip it entirely — no results rewrite, no ranking
      // recompute. Reopen (clears finalized_at) lets recompute resume.
      if (!league || league['finalized_at']) continue;

      const tournamentId = String(link['tournament_id']);
      const tournament = tournamentsById.get(tournamentId);
      // The links were filtered by these very ids, so this cannot be missing. It
      // throws rather than skipping because a silent skip would quietly drop a
      // tournament's results the moment somebody widened that filter.
      if (!tournament) {
        throw new BadRequestException(
          `Link names tournament ${tournamentId} outside event ${eventId}`,
        );
      }

      const leagueId = String(link['league_id']);
      let config = configByLeague.get(leagueId);
      if (!config) {
        config = await this.scoring.resolveConfig(normalizeScoringConfig(league['scoring_config']));
        configByLeague.set(leagueId, config);
      }
      work.push({ leagueId, tournament, groupName: linkGroupName(link), config });
    }
    return work;
  }

  /** One approved link: score its tournament, then replace that tournament's rows. */
  private async recomputeLink(
    leagueId: string,
    tournament: Row,
    groupName: string | null,
    config: LeagueScoringConfig,
  ) {
    const contributions = await this.computeTournamentContributions(
      leagueId,
      tournament,
      groupName,
      config,
    );
    await this.replaceTournamentResults(leagueId, String(tournament['id']), contributions);
  }

  /**
   * Gathering only — every rule lives in `league-freshness.ts`.
   *
   * No read is an aggregate: PostgREST rejects those, so
   * "latest" is expressed as order + limit 1. The per-tournament
   * loop is deliberate rather than one big fetch — it costs one single-row
   * query per linked tournament (a season links a handful, not thousands) and
   * avoids pulling every match row in the league just to take a maximum.
   */
  async getFreshness(leagueId: string, userId: string): Promise<LeagueFreshnessReport> {
    await this.assertCanManageLeague(leagueId, userId);
    const league = await this.getLeagueById(leagueId);

    const { data: links, error: linksError } = await this.supabase.service
      .from('league_tournament_links')
      .select(
        'tournament_id, computed_at, settings_key, tournaments(name, status, events(status, event_kind))',
      )
      .eq('league_id', leagueId)
      .eq('status', 'approved');
    if (linksError) throw databaseFailed('the read of league_tournament_links', linksError);

    const linkedTournaments: LinkedTournamentChange[] = [];
    for (const link of (links ?? []) as Row[]) {
      const tournamentId = String(link['tournament_id']);
      // `matches` has NO tournament_id — the reach is via phases. A direct
      // .eq('tournament_id') 400s, and a swallowed error would read as "no
      // matches", i.e. permanently fresh.
      const { data: latestMatch, error: latestMatchError } = await this.supabase.service
        .from('matches')
        .select('updated_at, phases!inner(tournament_id)')
        .eq('phases.tournament_id', tournamentId)
        .order('updated_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (latestMatchError) throw databaseFailed('the read of matches', latestMatchError);
      linkedTournaments.push({
        tournamentId,
        name: String((link['tournaments'] as { name?: string } | null)?.name ?? ''),
        canCount: feedsLeague(link['tournaments']),
        computedAt: (link['computed_at'] as string | null) ?? null,
        settingsKey: (link['settings_key'] as string | null) ?? null,
        lastChangedAt: (latestMatch as { updated_at?: string } | null)?.updated_at ?? null,
      });
    }

    // Resolved as a recompute would, so any door that changes them is seen: the League's own page,
    // or the platform's list of scoring systems.
    const settings = await this.scoring.resolveConfig(
      normalizeScoringConfig(league['scoring_config']),
    );
    return computeLeagueFreshness({
      finalizedAt: (league['finalized_at'] as string | null) ?? null,
      settingsKey: settingsKeyOf(settings),
      linkedTournaments,
    });
  }

  /**
   * What a recompute would complain about, without running one.
   *
   * `validateContributionIdentities` aborts the WHOLE recompute with a 400 when
   * any contributor lacks a global identity, and names at most five people
   * (`.slice(0, 5)`) — so on a big roster the organiser fixes five, runs it
   * again, and meets the next five. This lists all of them, and stays a pure
   * read: it never writes results and never throws on the condition it reports.
   */
  async getRecomputePreflight(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);

    // This walks a single League's links, so there is no batch of tournament
    // rows to draw on — each is still read on its own below.
    // A name is sent blank when nobody gave one: the page words it, with the bib (X2).
    const blocking: Array<{
      tournamentName: string;
      fighters: Array<{ name: string; bib: number | null }>;
    }> = [];
    const contributorIds = new Set<string>();

    for (const link of await this.approvedLinks(leagueId)) {
      const tournament = await this.getTournamentWithEvent(String(link['tournament_id']));
      const inputs = await this.buildContributionInputs(leagueId, tournament, linkGroupName(link));
      const tournamentName = String((link['tournaments'] as { name?: string } | null)?.name ?? '');
      const missing = inputs.filter((input) => !input.fighterId);
      if (missing.length > 0) {
        const fighters = missing.map((input) => ({
          name: input.fighterName,
          bib: input.bib ?? null,
        }));
        blocking.push({ tournamentName, fighters });
      }
      for (const input of inputs) if (input.fighterId) contributorIds.add(input.fighterId);
    }

    return {
      blocking,
      unstableIdentities: await this.findUnstableContributors([...contributorIds]),
    };
  }

  /**
   * Contributors who carry neither a club nor a HEMA Ratings id, so no matching
   * tier can link them at their next event and their points start over under a
   * fresh identity. Scoped to people who ACTUALLY scored — the roster-wide
   * version of this warning already fires when the identity is minted.
   */
  private async findUnstableContributors(fighterIds: string[]): Promise<string[]> {
    if (fighterIds.length === 0) return [];
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('display_name, club_id, hema_ratings_id')
      .in('id', fighterIds)
      .is('club_id', null)
      .is('hema_ratings_id', null);
    if (error) throw databaseFailed('the read of global_persons', error);
    return ((data ?? []) as Row[]).map((row) => String(row['display_name'] ?? ''));
  }

  /**
   * The Leagues that hold results of an Event, a Tournament or a club's Events (rulings 94, 233).
   * A super admin's delete reads them BEFORE it deletes: the cascade takes the results, and with
   * them the only record of which League tables carry the points. A failed read throws, so the
   * delete does not run blind.
   */
  async leaguesHoldingResultsOf(target: 'event' | 'tournament' | 'organization', id: string) {
    const results = this.supabase.service.from('league_tournament_results');
    const { data, error } =
      target === 'organization'
        ? await results
            .select('league_id, events!inner(organization_id)')
            .eq('events.organization_id', id)
        : await results.select('league_id').eq(`${target}_id`, id);
    if (error) throw new Error(`League results read failed: ${error.message}`);
    return [...new Set(((data ?? []) as Row[]).map((row) => String(row['league_id'])))];
  }

  /**
   * After a super admin's delete, the deleted points leave each League table (rulings 94,
   * 230-233): every League ranks again from the results the cascade left. It scores nothing again.
   * A finalized season stays frozen (231). Never throws (232): the delete is done and stands; a
   * failure is logged, and the League admin's Recompute still repairs the table.
   *
   * The race: any other write to one of these rankings (a recompute, a link review) that read the
   * results before the delete may land after this re-rank. And results written between the read
   * of `leagueIds` and the delete (the status ticker completing the Event) name a League this list
   * misses. Either way the table keeps the deleted points until the next recompute.
   */
  async rerankAfterDelete(leagueIds: string[], deleted: string): Promise<void> {
    for (const leagueId of leagueIds) {
      try {
        await this.rerankUnlessFinalized(leagueId);
      } catch (err) {
        this.logger.warn(
          `League ${leagueId} was not ranked again after the delete of ${deleted}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }
  }

  /** Re-rank from the stored results (the other links' stand), unless the season is finalized. */
  private async rerankUnlessFinalized(leagueId: string): Promise<void> {
    const league = await this.getLeagueById(leagueId);
    if (league['finalized_at']) return;
    const config = normalizeScoringConfig(league['scoring_config']);
    await this.rankLeagueFromResults(leagueId, await this.scoring.resolveConfig(config));
  }

  /**
   * One League's approved links, with the Tournament (name, Event, both statuses) and the pool
   * group — the standings' columns, the Recompute and its preflight read it. Carries
   * `league_groups(name)` for the same reason recomputeForEvent's query does: it is the one owner
   * of the group name now that the per-link lookup is gone. A failed read is a 5xx.
   */
  private async approvedLinks(leagueId: string): Promise<Row[]> {
    const { data, error } = await this.supabase.service
      .from('league_tournament_links')
      .select(
        'tournament_id, tournaments(id, name, weapon, event_id, status, events(name, start_date, status, event_kind)), league_groups(name)',
      )
      .eq('league_id', leagueId)
      .eq('status', 'approved');
    if (error) throw new Error(`league links read failed: ${error.message}`);
    return (data ?? []) as Row[];
  }

  /**
   * The league admin's Recompute (ruling 178a): re-score every approved link, then rank. A
   * Tournament published since its Event completed adds its points now; one back in draft loses
   * them. Scoring otherwise runs only when an Event completes (`recomputeForEvent`).
   */
  async recomputeLeagueRankings(leagueId: string, userId?: string) {
    if (userId) await this.assertCanManageLeague(leagueId, userId);
    const league = await this.getLeagueById(leagueId);
    // Freeze guard: a finalized season's table is frozen — refuse to recompute
    // it (the manual-recompute endpoint surfaces this as a 400). recomputeForEvent
    // already skips finalized leagues, so its internal calls never reach here.
    if (league['finalized_at']) {
      throw new BadRequestException(
        'This league season is finalized. Reopen it before recomputing rankings.',
      );
    }
    const began = new Date().toISOString();
    const config = await this.scoring.resolveConfig(
      normalizeScoringConfig(league['scoring_config']),
    );
    const tournaments: Row[] = [];
    for (const link of await this.approvedLinks(leagueId)) {
      const tournament = await this.getTournamentWithEvent(String(link['tournament_id']));
      await this.recomputeLink(leagueId, tournament, linkGroupName(link), config);
      tournaments.push(tournament);
    }
    const rankings = await this.rankLeagueFromResults(leagueId, config);
    await this.markComputed(leagueId, tournaments, began, config);
    return rankings;
  }

  /**
   * Dates the links a recompute counted, for the freshness badge (0367), once the table is ranked
   * with them: whatever they gave, since a Tournament not decided yet leaves no row to tell by. One
   * that feeds no League lost its points in the recompute, so its date goes: published later, with no
   * bout changed, it has none, and the badge names it. `config` is the one the recompute scored by:
   * settings saved while it ran are other settings, and the badge says so.
   *
   * The races. `tournaments` are the very rows the recompute scored by, so one published meanwhile is
   * told as it was read. `began`, not the end: a bout corrected while the recompute ran may have been read
   * before the correction, so it counts as changed since. And a link that left meanwhile took its
   * points and its date with it: it is no longer approved, so it gets none here. Not held: two recomputes
   * at once over a save of the settings can leave the new key on points of the old ones; the next clears it.
   */
  private async markComputed(
    leagueId: string,
    tournaments: Row[],
    began: string,
    config: LeagueScoringConfig,
  ): Promise<void> {
    const counted = { computed_at: began, settings_key: settingsKeyOf(config) };
    for (const [date, rows] of [
      [counted, tournaments.filter((row) => feedsLeague(row))],
      [{ computed_at: null }, tournaments.filter((row) => !feedsLeague(row))],
    ] as const) {
      if (rows.length === 0) continue;
      const { error } = await this.supabase.service
        .from('league_tournament_links')
        .update(date)
        .eq('league_id', leagueId)
        .in(
          'tournament_id',
          rows.map((row) => String(row['id'])),
        )
        .eq('status', 'approved');
      if (error) throw databaseFailed('the write of league_tournament_links', error);
    }
  }

  /**
   * Rank one League from its stored tournament results, with the scoring config
   * already resolved.
   *
   * Split from `recomputeLeagueRankings` so `recomputeForEvent` can resolve each
   * League's config once and reuse it here — resolving it again per League was
   * one of two duplicate resolutions on that path. The freeze guard stays with
   * the public method: `recomputeForEvent` filters finalized Leagues out before
   * it ever gets here.
   */
  private async rankLeagueFromResults(leagueId: string, config: LeagueScoringConfig) {
    // The display name is EMBEDDED rather than left empty, and that is
    // load-bearing rather than cosmetic.
    //
    // `compareRankings` ends in `fighterName.localeCompare(...)`, falling back to
    // the fighter id only when the names are equal. This is the one path that
    // writes `league_rankings`, so passing '' for every name made that
    // comparison always return 0 and handed the last word to
    // `fighterId.localeCompare` — ordering fighters level on every configured
    // rung by their global-person UUID. Stable within one database and arbitrary
    // everywhere else: restore a season from an archive, where identities are
    // recreated with new ids, and tied fighters reshuffle for no visible reason.
    //
    // `league_tournament_results` carries no name column (migration 0015), so the
    // name is read through the same `global_persons` embed the standings query
    // uses. Joined rather than denormalised on purpose — a stored copy would go
    // stale the first time somebody corrects a spelling.
    const { data: resultRows, error: resultsError } = await this.supabase.service
      .from('league_tournament_results')
      .select('*, global_persons(display_name)')
      .eq('league_id', leagueId);
    if (resultsError) throw databaseFailed('the read of league_tournament_results', resultsError);
    const rows = (resultRows ?? []) as Row[];
    const tables = rows.length > 0 ? await this.currentTables(leagueId, config) : new Map();
    const contributions: LeagueTournamentContribution[] = rows.map((row) => ({
      leagueId,
      tournamentId: String(row['tournament_id']),
      eventId: String(row['event_id']),
      fighterId: String(row['global_person_id']),
      fighterName: String(
        (row['global_persons'] as { display_name?: string | null } | null)?.display_name ?? '',
      ),
      clubName: null,
      clubCity: null,
      rankingGroupKey: tables.get(String(row['tournament_id'])) ?? String(row['ranking_group_key']),
      weapon: null,
      groupName: null,
      finalRank: Number(row['final_rank']),
      leaguePoints: Number(row['league_points']),
      medal: (row['medal'] as LeagueTournamentContribution['medal']) ?? null,
      doubleHits: Number(row['double_hits'] ?? 0),
    }));
    const rankings = this.scoring.computeRankingsFromContributions(config, contributions);
    await this.replaceRankings(leagueId, rankings);
    if (rows.length > 0) await this.markRankedByOthers(leagueId, config);
    return rankings;
  }

  /**
   * A table ranked by other settings than some of its points: those links match no settings until a
   * recompute. A group renamed after a change of the tie-breakers ranks by the new ones; put back, the
   * links would match again, over a table ranked by the others. A recompute writes the real key after.
   */
  private async markRankedByOthers(leagueId: string, config: LeagueScoringConfig): Promise<void> {
    const { error } = await this.supabase.service
      .from('league_tournament_links')
      .update({ settings_key: '' })
      .eq('league_id', leagueId)
      .neq('settings_key', settingsKeyOf(config));
    if (error) throw databaseFailed('the write of league_tournament_links', error);
  }

  /**
   * The table each linked Tournament's results belong to NOW, by Tournament id.
   *
   * A stored result keeps the table it was scored for. An Event that completes scores its own
   * Tournaments alone, so after "Men" became "Men Open" the season was two tables, each Fighter with
   * half of their points in each. Read off the link here, a new name, a deleted group, a Tournament
   * moved to another group and a new way to write a table's name all move every result at once.
   */
  private async currentTables(
    leagueId: string,
    config: LeagueScoringConfig,
  ): Promise<Map<string, string>> {
    const links = await this.approvedLinks(leagueId);
    return new Map(
      links.map((link) => {
        const weapon = ((link['tournaments'] as Row | null)?.['weapon'] as string | null) ?? null;
        return [
          String(link['tournament_id']),
          groupKey(config, { weapon, groupName: linkGroupName(link) }),
        ];
      }),
    );
  }

  async standings(leagueId: string, group?: string) {
    const league = await this.getLeagueById(leagueId);
    if (league['public_visibility'] !== true || league['status'] !== 'published') {
      throw new NotFoundException(`League ${leagueId} not found`);
    }
    return this.fetchStandingsPayload(league, leagueId, group, 'public');
  }

  /**
   * Same standings shape as the public endpoint but auth-gated on
   * league-manage permissions instead of public visibility — lets the
   * admin Ranking page render rankings for draft / unlisted leagues
   * that the operator still owns. It names every approved link, a draft
   * Tournament's included, as the league's links list does.
   */
  async adminStandings(leagueId: string, userId: string, group?: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const league = await this.getLeagueById(leagueId);
    return this.fetchStandingsPayload(league, leagueId, group, 'league admin');
  }

  /** The public page names only public Tournaments (ruling 163); the league admin's names all. */
  private async fetchStandingsPayload(
    league: Row,
    leagueId: string,
    group: string | undefined,
    reader: StandingsReader,
  ) {
    let q = this.supabase.service
      .from('league_rankings')
      .select(
        '*, global_persons(display_name, slug, deleted_at, merged_into_id, account_deleted_at, clubs(name, city))',
      )
      .eq('league_id', leagueId)
      // `position` is the ranker's order inside a table (ruling 1376, migration 0309): tied
      // Fighters share a rank, so a sort by rank left their order to the database.
      .order('ranking_group_key', { ascending: true })
      .order('position', { ascending: true });
    if (group) q = q.eq('ranking_group_key', group) as typeof q;
    const { data, error } = await q;
    if (error) throw databaseFailed('the read of league_rankings', error);
    const { columns, pendingTournaments } = await this.standingsColumns(leagueId, reader);

    // Per-row deciding tie-breaker: for each fighter, the first configured
    // tie-breaker key on which they differ from the fighter directly above them
    // in the same ranking group. Read-time derivation over the already-sorted
    // rows — no migration; every value it needs is on the row already.
    // By the order that ranked them: the scoring system's own comes before the League's stored one.
    const { tieBreakers } = await this.scoring.resolveConfig(
      normalizeScoringConfig(league['scoring_config']),
    );
    const linked = await withFighterSlugs({ supabase: this.supabase }, (data ?? []) as Row[]);
    const rows = attachDecidingTiebreaks(linked, tieBreakers);

    return { league, columns, rows, pendingTournaments };
  }

  /**
   * The standings' Tournament columns (the approved links this reader may see), and those that
   * have contributed no results yet — i.e. not decided (bracket final unsettled / pool-only still
   * in play). Derived cheaply from persisted state: recompute writes league_tournament_results
   * only for decided tournaments, so an approved link with no results row is still awaiting
   * results. One extra SELECT, no per-tournament recompute.
   */
  private async standingsColumns(leagueId: string, reader: StandingsReader) {
    const approved = await this.approvedLinks(leagueId);
    const columns = reader === 'public' ? approved.filter(isPublicLink) : approved;
    const { data: resultRows, error } = await this.supabase.service
      .from('league_tournament_results')
      .select('tournament_id')
      .eq('league_id', leagueId);
    if (error) throw databaseFailed('the read of league_tournament_results', error);
    const countedTournamentIds = new Set(
      ((resultRows ?? []) as Row[]).map((row) => String(row['tournament_id'])),
    );
    const pendingTournaments = columns
      .filter((link) => !countedTournamentIds.has(String(link['tournament_id'])))
      .map((link) => {
        const tournament = (link['tournaments'] as Row | null) ?? null;
        const event = tournament ? ((tournament['events'] as Row | null) ?? null) : null;
        return {
          tournamentId: String(link['tournament_id']),
          name: tournament ? String(tournament['name'] ?? '') : '',
          eventName: event ? String(event['name'] ?? '') : '',
        };
      });
    return { columns, pendingTournaments };
  }

  /**
   * Club / team standings, aggregated at read time from `league_rankings`
   * (no new table). Public-gated exactly like `standings`.
   */
  async clubStandings(leagueId: string, group?: string) {
    const league = await this.getLeagueById(leagueId);
    if (league['public_visibility'] !== true || league['status'] !== 'published') {
      throw new NotFoundException(`League ${leagueId} not found`);
    }
    return this.fetchClubStandingsPayload(league, leagueId, group);
  }

  /**
   * Admin-side club standings — manage-gated instead of public-visibility gated,
   * mirroring the `standings` / `adminStandings` split.
   */
  async adminClubStandings(leagueId: string, userId: string, group?: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const league = await this.getLeagueById(leagueId);
    return this.fetchClubStandingsPayload(league, leagueId, group);
  }

  private async fetchClubStandingsPayload(league: Row, leagueId: string, group?: string) {
    let q = this.supabase.service
      .from('league_rankings')
      .select(
        'global_person_id, ranking_group_key, total_points, medal_count, global_persons(display_name, club_id, clubs(id, name, city))',
      )
      .eq('league_id', leagueId);
    if (group) q = q.eq('ranking_group_key', group) as typeof q;
    const { data, error } = await q;
    if (error) throw databaseFailed('the read of league_rankings', error);
    const { clubs, unaffiliated } = aggregateClubStandings((data ?? []) as Row[]);
    return { league, clubs, unaffiliated };
  }

  // ── Season lifecycle: clone + finalize ──────────────────────────────────────

  /**
   * Roll a league into a new season: create a NEW league copying the
   * configuration (name, scoring, description, logo) and the management
   * structure (groups, org roles, user roles), but NONE of the results —
   * league_tournament_links, league_tournament_results and league_rankings are
   * deliberately not copied, so the new season starts empty. The clone starts as
   * a draft; the operator publishes it when ready.
   */
  async clone(leagueId: string, dto: { seasonYear: number; name?: string }, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    const source = await this.getLeagueById(leagueId);
    const name = (dto.name?.trim() || String(source['name'] ?? '')).trim();
    if (name.length < 2) throw new BadRequestException('League name is required');
    const slug = await this.generateUniqueLeagueSlug(name, dto.seasonYear);

    const { data, error } = await this.supabase.service
      .from('leagues')
      .insert({
        name,
        slug,
        season_year: dto.seasonYear,
        description: source['description'] ?? null,
        logo_url: source['logo_url'] ?? null,
        scoring_system: source['scoring_system'],
        scoring_config: source['scoring_config'],
        created_by_user_id: userId,
      })
      .select('*')
      .single();
    if (error) {
      if (isUniqueViolation(error)) throw new ConflictException('League slug exists');
      throw databaseFailed('the write of leagues', error);
    }
    const newLeagueId = String((data as Row)['id']);

    // Copy groups (name + sort_order) — NOT tournament links / results / rankings.
    const groups = await this.listRows('league_groups', 'league_id', leagueId);
    if (groups.length > 0) {
      const { error: groupErr } = await this.supabase.service.from('league_groups').insert(
        groups.map((g) => ({
          league_id: newLeagueId,
          name: String(g['name'] ?? ''),
          sort_order: Number(g['sort_order'] ?? 0),
        })),
      );
      if (groupErr) throw databaseFailed('the write of league_groups', groupErr);
    }

    // Copy organization roles verbatim.
    const orgRoles = await this.listRows('league_organization_roles', 'league_id', leagueId);
    if (orgRoles.length > 0) {
      const { error: orgErr } = await this.supabase.service
        .from('league_organization_roles')
        .insert(
          orgRoles.map((r) => ({
            league_id: newLeagueId,
            organization_id: String(r['organization_id']),
            role: String(r['role']),
          })),
        );
      if (orgErr) throw databaseFailed('the write of league_organization_roles', orgErr);
    }

    // Copy user roles, then guarantee the cloner keeps an owner grant so they can
    // manage the new season even if they only reached the source via their org
    // or as a super admin (no direct row to copy). Deduped by user so the batch
    // never carries the same user twice.
    const userRoles = await this.listRows('league_user_roles', 'league_id', leagueId);
    const roleByUser = new Map<string, string>();
    for (const r of userRoles) roleByUser.set(String(r['user_id']), String(r['role']));
    if (!roleByUser.has(userId)) roleByUser.set(userId, 'owner');
    const { error: userErr } = await this.supabase.service.from('league_user_roles').insert(
      [...roleByUser.entries()].map(([user_id, role]) => ({
        league_id: newLeagueId,
        user_id,
        role,
      })),
    );
    if (userErr) throw databaseFailed('the write of league_user_roles', userErr);

    return data;
  }

  /** Freeze a season: stamp finalized_at so recompute stops moving the table. */
  async finalize(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    return this.setFinalizedAt(leagueId, new Date().toISOString());
  }

  /** Reopen a finalized season: clear finalized_at so recompute resumes. */
  async reopen(leagueId: string, userId: string) {
    await this.assertCanManageLeague(leagueId, userId);
    return this.setFinalizedAt(leagueId, null);
  }

  private async setFinalizedAt(leagueId: string, value: string | null) {
    const { data, error } = await this.supabase.service
      .from('leagues')
      .update({ finalized_at: value, updated_at: new Date().toISOString() })
      .eq('id', leagueId)
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of leagues', error);
    return data;
  }

  /**
   * A slug not yet taken by another league: the slug of the name (`slugFromName`, the same
   * helper the new-League form uses), then the name + season year, then a numbered suffix on that.
   */
  private async generateUniqueLeagueSlug(name: string, seasonYear: number): Promise<string> {
    const base = slugFromName(name) || 'league';
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('slug')
      .ilike('slug', `${base}%`);
    if (error) throw databaseFailed('the read of leagues', error);
    const taken = new Set(((data ?? []) as Row[]).map((row) => String(row['slug'])));
    for (const candidate of [base, `${base}-${seasonYear}`]) {
      if (!taken.has(candidate)) return candidate;
    }
    let n = 2;
    let candidate = `${base}-${seasonYear}-${n}`;
    while (taken.has(candidate)) {
      n += 1;
      candidate = `${base}-${seasonYear}-${n}`;
    }
    return candidate;
  }

  /**
   * The season report, as rows: the route writes the file asked for (`csvDownload`). In the French
   * Excel file the double-hit average (`1.5`) is written `1,5`; it is the one decimal column.
   */
  async finalReportRows(leagueId: string): Promise<unknown[][]> {
    const standings = await this.standings(leagueId);
    return [
      [
        'ranking_group',
        'league_rank',
        'fighter',
        'total_points',
        'participation_count',
        'medal_count',
        'double_hit_average',
      ],
      ...(standings.rows as Row[]).map((row) => [
        row['ranking_group_key'],
        row['rank'],
        (row['global_persons'] as Row | null)?.['display_name'] ?? row['global_person_id'],
        row['total_points'],
        row['participation_count'],
        row['medal_count'],
        row['double_hit_average'],
      ]),
    ];
  }

  async finalReportHtml(leagueId: string): Promise<string> {
    const standings = await this.standings(leagueId);
    const league = standings.league as Row;
    const rows = (standings.rows as Row[])
      .map((row) => {
        const fighter = row['global_persons'] as Row | null;
        return `<tr><td>${html(leagueGroupName(String(row['ranking_group_key'] ?? '')))}</td><td>${html(row['rank'])}</td><td>${html(fighter?.['display_name'] ?? row['global_person_id'])}</td><td>${html(row['total_points'])}</td></tr>`;
      })
      .join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${html(league['name'])}</title><style>body{font-family:Arial,sans-serif}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:6px}.medal{font-weight:700}</style></head><body><h1>${html(league['name'])}</h1><table><thead><tr><th>Group</th><th>Rank</th><th>Fighter</th><th>Points</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
  }

  private async computeTournamentContributions(
    leagueId: string,
    tournament: Row,
    groupName: string | null,
    config: LeagueScoringConfig,
  ): Promise<LeagueTournamentContribution[]> {
    const inputs = await this.buildContributionInputs(leagueId, tournament, groupName);
    // An unrated event kind or an undecided bracket yields no inputs, and the
    // scoring engine must not be reached in that case — the early returns used
    // to live in this method and tests guard that they still short-circuit.
    // `replaceTournamentResults` still deletes on an empty result, so the
    // self-heal in both directions is unaffected.
    if (inputs.length === 0) return [];
    return this.scoring.toTournamentContributions(config, inputs);
  }

  /**
   * The gathering half of a recompute, stopping one step BEFORE
   * `toTournamentContributions` validates identities and throws.
   *
   * Split out so the pre-flight can inspect what a recompute would find without
   * triggering the 400 it is trying to explain. Every precondition stays here —
   * event kind, decided placements, registrations with a placement — because a
   * pre-flight that skipped them would nag about people who cannot block
   * anything.
   */
  private async buildContributionInputs(
    leagueId: string,
    tournament: Row,
    groupName: string | null,
  ): Promise<TournamentContributionInput[]> {
    const tournamentId = String(tournament['id']);
    // Returning no contributions makes replaceTournamentResults delete any
    // existing rows for this tournament, so a recompute (incl. the one
    // updateEvent triggers when an event's kind changes) self-heals in BOTH
    // directions: rows drop when an event becomes unrated, or a tournament goes
    // back to draft, and come back when it is standard and public again.
    if (!feedsLeague(tournament)) return [];
    // No placement service wired (only in some unit constructions) → nothing to
    // score. Production always injects it.
    if (!this.placement) return [];
    // Resolve the authoritative placement FIRST. Not decided yet (bracket final
    // unsettled, or a pool-only tournament still in play) → contribute nothing,
    // and skip the identity/match/exchange reads entirely. Like an unrated kind,
    // this self-heals: rows are deleted until the tournament decides, so league
    // points never reflect a mid-play snapshot.
    const placements = await this.placement.getTournamentPlacements(tournamentId);
    if (!placements.decided) return [];
    const [registrations, matches] = await Promise.all([
      this.listRegistrationsWithIdentity(tournamentId),
      this.listMatchesForTournament(tournamentId),
    ]);
    const matchIds = matches.map((match) => String(match['id']));
    const exchanges =
      matchIds.length === 0 ? [] : await this.listRowsIn('exchanges', 'match_id', matchIds);
    const doubleHits = this.doubleHitsByRegistration(matches, exchanges);
    return this.toContributionInputs(
      leagueId,
      tournament,
      groupName,
      registrations,
      doubleHits,
      placements,
    );
  }

  /**
   * Build one league contribution per registration from the authoritative
   * tournament placement (the SAME `computeFinalRanking` the public tournament
   * page and fighter profiles use). `finalRank` + `resultKind` come from the
   * shared placement; identity (global_person_id) + double-hits stay sourced
   * here. Registrations with no placement (didn't compete / not in the ranked
   * field) are skipped.
   */
  private toContributionInputs(
    leagueId: string,
    tournament: Row,
    groupName: string | null,
    registrations: Row[],
    doubleHits: Map<string, number>,
    placements: { byEntrantId: Map<string, { place: number; resultKind: string }> },
  ): TournamentContributionInput[] {
    const inputs: TournamentContributionInput[] = [];
    for (const registration of registrations) {
      const registrationId = String(registration['id']);
      const placement = placements.byEntrantId.get(registrationId);
      if (!placement) continue;
      const person = registration['persons'] as Row | null;
      const fighter = registration['global_persons'] as Row | null;
      const name =
        String(fighter?.['display_name'] ?? '').trim() ||
        `${person?.['given_name'] ?? ''} ${person?.['family_name'] ?? ''}`.trim();
      inputs.push({
        leagueId,
        tournamentId: String(tournament['id']),
        eventId: String(tournament['event_id']),
        fighterId:
          ((registration['persons'] as { global_person_id?: string | null } | null)
            ?.global_person_id ??
            null) ||
          null,
        fighterName: name,
        clubName: null,
        clubCity: null,
        weapon: (tournament['weapon'] as string | null) ?? null,
        groupName,
        finalRank: placement.place,
        resultKind: placement.resultKind as TournamentContributionInput['resultKind'],
        doubleHits: doubleHits.get(registrationId) ?? 0,
        bib: (registration['bib_number'] as number | null | undefined) ?? null,
      });
    }
    return inputs;
  }

  private doubleHitsByRegistration(matches: Row[], exchanges: Row[]): Map<string, number> {
    const matchById = new Map(matches.map((match) => [String(match['id']), match]));
    const result = new Map<string, number>();
    for (const exchange of exchanges) {
      if (exchange['type'] !== 'double' || exchange['voided']) continue;
      const match = matchById.get(String(exchange['match_id']));
      if (!match) continue;
      for (const key of ['red_registration_id', 'blue_registration_id']) {
        const registrationId = String(match[key] ?? '');
        if (registrationId) result.set(registrationId, (result.get(registrationId) ?? 0) + 1);
      }
    }
    return result;
  }

  /**
   * Replace one tournament's contributions to a league, atomically.
   *
   * The delete and the insert live inside a Postgres function (migration 0190),
   * so a rejected insert takes the delete back with it. As two PostgREST calls
   * the delete committed on its own, and a failing insert left the league
   * holding nothing for this tournament. An empty set is still a real answer —
   * it is how an event turning unrated clears its rows — so the call is made
   * either way rather than short-circuited.
   */
  private async replaceTournamentResults(
    leagueId: string,
    tournamentId: string,
    contributions: LeagueTournamentContribution[],
  ) {
    const { error } = await this.supabase.service.rpc('replace_league_tournament_results', {
      p_league_id: leagueId,
      p_tournament_id: tournamentId,
      p_rows: contributions.map(toTournamentResultPayload),
    });
    if (error) throw databaseFailed('the call of replace_league_tournament_results', error);
  }

  /**
   * Replace a league's whole standings table, atomically. Same reasoning as
   * `replaceTournamentResults`, and this is the one path that writes it.
   */
  private async replaceRankings(leagueId: string, rankings: LeagueRankingRow[]) {
    const { error } = await this.supabase.service.rpc('replace_league_rankings', {
      p_league_id: leagueId,
      p_rows: rankings.map(toRankingPayload),
    });
    if (error) throw databaseFailed('the call of replace_league_rankings', error);
  }

  private async getTournamentWithEvent(tournamentId: string): Promise<Row> {
    const { data, error } = await this.supabase.service
      .from('tournaments')
      .select('*, events(organization_id, event_kind, status)')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    if (!data) throw new NotFoundException(`Tournament ${tournamentId} not found`);
    return flattenTournamentEvent(data as Row);
  }

  private async getLeagueById(leagueId: string): Promise<Row> {
    const { data, error } = await this.supabase.service
      .from('leagues')
      .select('*')
      .eq('id', leagueId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of leagues', error);
    if (!data) throw new NotFoundException(`League ${leagueId} not found`);
    return data as Row;
  }

  /** Public for the league's join-requests list (its own controller). */
  async assertCanManageLeague(leagueId: string, userId: string) {
    if (!(await this.canManageLeague(leagueId, userId))) {
      throw new ForbiddenException('League admin access required');
    }
  }

  /** A failed read is not a verdict: it throws, as `assertOrgRole`'s does. */
  private async canManageLeague(leagueId: string, userId: string): Promise<boolean> {
    if (await this.isPlatformStaffAdmin(userId)) return true;
    const { data: directRole, error } = await this.supabase.service
      .from('league_user_roles')
      .select('role')
      .eq('league_id', leagueId)
      .eq('user_id', userId)
      .in('role', ['admin', 'owner'])
      .maybeSingle();
    if (error) throw databaseFailed('the read of league_user_roles', error);
    if (directRole) return true;

    return this.hasOrgManagePath(leagueId, userId);
  }

  /**
   * True when the user manages this league through an organization they admin,
   * i.e. their access survives the removal of any personal league_user_roles
   * row. Shared with removeUserRole so its self-removal error can't claim the
   * caller is losing access they in fact keep via their org.
   */
  private async hasOrgManagePath(leagueId: string, userId: string): Promise<boolean> {
    const adminOrgIds = await this.orgIdsAdminedBy(userId);
    if (adminOrgIds.length === 0) return false;

    // .limit(1), not .maybeSingle(): a user who admins two orgs that both hold
    // a role on this league matches two rows, which nulls `data` and sets
    // PGRST116 — silently denying a manager access to their own league.
    const { data: orgRoles, error } = await this.supabase.service
      .from('league_organization_roles')
      .select('id')
      .eq('league_id', leagueId)
      .in('organization_id', adminOrgIds)
      .in('role', ['admin', 'owner'])
      .limit(1);
    if (error) throw databaseFailed('the read of league_organization_roles', error);
    return Array.isArray(orgRoles) && orgRoles.length > 0;
  }

  /** The organisations `userId` is an admin or owner of. */
  private async orgIdsAdminedBy(userId: string): Promise<string[]> {
    const orgMemberships = await this.listRows('organization_members', 'user_id', userId);
    return orgMemberships
      .filter((row) => ['admin', 'owner'].includes(String(row['role'])))
      .map((row) => String(row['organization_id']));
  }

  /**
   * The leagues in which a club `userId` admins holds ANY role, member included
   * (operator ruling 76): such a club's Leagues tab already shows the league,
   * drafts too, so its draft is attachable for that admin. Not a manage path.
   */
  private async leaguesOfClubsAdminedBy(userId: string): Promise<Set<string>> {
    const adminOrgIds = await this.orgIdsAdminedBy(userId);
    if (adminOrgIds.length === 0) return new Set();
    const { data, error } = await this.supabase.service
      .from('league_organization_roles')
      .select('league_id')
      .in('organization_id', adminOrgIds);
    if (error) throw databaseFailed('the read of league_organization_roles', error);
    return new Set(((data ?? []) as Row[]).map((row) => String(row['league_id'])));
  }

  /**
   * True when the league keeps at least one manager once `excludedUserId`'s
   * personal grant is gone. Counts BOTH axes on purpose: a league managed only
   * through an organization is legitimate, and so is one whose individual grants
   * are all `admin` with no `owner` — so neither "keep one owner" nor "keep one
   * league_user_roles row" is the right invariant.
   */
  private async wouldRetainAManager(leagueId: string, excludedUserId: string): Promise<boolean> {
    const { data: userRoles, error: userError } = await this.supabase.service
      .from('league_user_roles')
      .select('user_id')
      .eq('league_id', leagueId)
      .in('role', ['admin', 'owner'])
      .neq('user_id', excludedUserId)
      .limit(1);
    if (userError) throw databaseFailed('the read of league_user_roles', userError);
    if (Array.isArray(userRoles) && userRoles.length > 0) return true;

    const { data: orgRoles, error: orgError } = await this.supabase.service
      .from('league_organization_roles')
      .select('id')
      .eq('league_id', leagueId)
      .in('role', ['admin', 'owner'])
      .limit(1);
    if (orgError) throw databaseFailed('the read of league_organization_roles', orgError);
    return Array.isArray(orgRoles) && orgRoles.length > 0;
  }

  /**
   * Platform admins and above.
   *
   * League management is squarely the platform-admin domain, and the widening
   * matters here more than anywhere else: `/admin/leagues/*` carries NO route
   * guard, so `assertCanManageLeague` is the only gate on it. Named for the
   * tier rather than "isSuperAdmin" so the next reader is not misled about
   * what passes.
   */
  private async isPlatformStaffAdmin(userId: string): Promise<boolean> {
    return hasPlatformTier(this.supabase, userId, 'platform_admin');
  }

  private async listMatchesForTournament(tournamentId: string): Promise<Row[]> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select('*, phases!inner(tournament_id)')
      .eq('phases.tournament_id', tournamentId);
    if (error) throw databaseFailed('the read of matches', error);
    return (data ?? []) as Row[];
  }

  private async listRows(table: ListedTable, column: string, value: string): Promise<Row[]> {
    const { data, error } = await this.supabase.service.from(table).select('*').eq(column, value);
    if (error) throw databaseFailed(`the read of ${table}`, error);
    return (data ?? []) as Row[];
  }

  /**
   * Registrations joined with their canonical identity. Identity flows
   * via person_id → persons.global_person_id (the legacy
   * registrations.fighter_id column was retired in 0083).
   */
  private async listRegistrationsWithIdentity(tournamentId: string): Promise<Row[]> {
    const { data, error } = await this.supabase.service
      .from('registrations')
      .select('*, persons!inner(global_person_id, given_name, family_name)')
      .eq('tournament_id', tournamentId);
    if (error) throw databaseFailed('the read of registrations', error);
    return (data ?? []) as Row[];
  }

  private async listRowsIn(table: 'exchanges', column: string, values: string[]): Promise<Row[]> {
    const { data, error } = await this.supabase.service.from(table).select('*').in(column, values);
    if (error) throw databaseFailed(`the read of ${table}`, error);
    return (data ?? []) as Row[];
  }
}

/**
 * Coercion only — the escaping itself belongs to `@myclash/types`, as the CSV's
 * does. This used to be a private escaper that missed `'`, which is exactly the
 * divergence the shared one exists to prevent.
 */
const html = (value: unknown): string => escapeHtml(String(value ?? ''));
