import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { UploadLimit } from '../../common/read-upload';
import { ROUND_CODE_INPUTS, roundCodeFromMatchRow } from '../matches/round-code.helper';
import { logReason, unreadable } from '../../common/log-reason';
import { storageFailed } from '../../common/storage-answer';
import { ensurePublicBucket } from '../../common/storage-bucket';
import { asEventKind, countsTowardStats, type ImportRowProblem } from '@myclash/types';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { firstPubliclyKnown, publiclyKnownProfileIds } from '../../common/auth/hidden-entrants';
import { sanitizePostgrestFilterValue } from '../../common/postgrest-filter';
import { SupabaseService } from '../supabase/supabase.service';
import { HemaRatingsService } from '../hema-ratings/hema-ratings.service';
import { CsvImportService, type CsvRow } from '../persons/csv-import.service';
import { GLOBAL_IMPORT_COLUMNS } from '../persons/csv-columns';
import { DIRECTORY_WEAPONS_SHOWN, readFighterWeaponNames } from './fighter-weapon-names';
import {
  readWeaponCatalog,
  replaceFighterWeaponsFromCell,
  unknownWeaponNames,
  type CatalogWeaponRow,
} from './weapon-import.util';
import { isFieldPublic, VISIBILITY_FIELDS, type VisibilityField } from './public-visibility';
import {
  applyReachable,
  isIndexable,
  DIRECTORY_COLUMNS,
  REACHABLE_COLUMNS,
  type DirectoryRow,
} from './directory-predicate';
import { editedProfileGone, isLiveProfile, pickedProfileGone } from './live-profile';
import { readEveryLiveProfileName } from './live-profile-names';
// Value import (NOT `import type`) — DI-injected, so the runtime needs the
// class metadata preserved.
import { TournamentPlacementService } from '../tournament-placement/tournament-placement.service';
// Value import for the same DI reason as TournamentPlacementService above.
import { ErasureService } from '../privacy/erasure.service';
import type {
  CreateFighterDto,
  CreateGlobalPersonDto,
  FighterQueryDto,
  GlobalPersonQueryDto,
  ImportDecisionDto,
  PublicFighterQueryDto,
  PromoteFighterDto,
  UpdateGlobalPersonDto,
  UpdateMyFighterProfileDto,
  UpdateFighterDto,
} from './dto/fighters.dto';
import {
  buildFighterCareer,
  type CareerExchangeInput,
  type CareerLeagueRankingInput,
  type CareerMatchInput,
  type CareerPenaltyInput,
  type CareerProtestInput,
  type CareerRegistrationInput,
  type TournamentPlacement,
} from '@myclash/rules/results';
import {
  buildRefereeStats,
  type MatchFighters,
  type RefereeAssignmentInput,
  type RefereeMatchDurationInput,
  type RefereePenaltyInput,
  type RefereeProtestInput,
  type RefereeSkillInfo,
} from './referee-stats';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';
import { sideColorsFromScoringConfig } from '../events/side-colors';
import { readPublicSparLine } from '../fightbook/spar-public-line';
import {
  buildProfileRecentMatch,
  deriveMatchOutcome,
  type ProfileRecentMatch,
  type RecentMatchRow,
} from './recent-matches';
import {
  databaseFailed,
  isPastTheEnd,
  isUniqueViolation,
  pagedReadOrFault,
} from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { GLOBAL_PERSON_EMAIL_KEY } from '../identity/global-person-resolver.service';
import {
  GLOBAL_PERSON_HEMA_KEY,
  hemaRatingsIdTaken,
  storedHemaRatingsId,
} from '../identity/hema-ratings-number';
import { sameName, type NameParts } from '../identity/same-name';
import { listBoardOf } from '../matches/list-board';
import { dutiesInPlannedOrder } from './duties-in-planned-order';
import { readRefereeBouts, refereeBoutSides } from './referee-bouts';
import { PageReadFailed, readEveryRowById } from '../../common/read-every-row-by-id';
import {
  readEveryRowOfList,
  readEveryRowOfListOrFault,
} from '../../common/read-every-row-in-chunks';

export interface MatchSummary {
  id: string;
  matchScheduledAt: string | null;
  eventId: string;
  eventName: string;
  /** The Event's address: with the bout's id, where the bout's public page is. */
  eventSlug: string;
  eventDate: string;
  tournamentId: string;
  tournamentName: string;
  weapon: string;
  opponentName: string;
  ourScore: number;
  opponentScore: number;
  /** Null while the bout is not finished: a bout in play has no result yet, only a score. */
  outcome: 'win' | 'loss' | 'draw' | null;
  status: string;
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50);
}

// Fighter profile photos live in their own bucket (not the events
// `event-assets` bucket) so their 15 MB cap isn't blocked by that
// bucket's 10 MB `fileSizeLimit`. The client cropper re-encodes to a
// small square JPEG, so real uploads are tiny; the cap guards the raw
// source file that slips through client-side validation.
const FIGHTER_PHOTO_BUCKET = 'fighter-photos';
const FIGHTER_PHOTO_MAX_BYTES = 15 * 1024 * 1024;
/** The Fighter photo, read under it (`read-upload.ts`). */
export const FIGHTER_PHOTO_UPLOAD: UploadLimit = {
  maxBytes: FIGHTER_PHOTO_MAX_BYTES,
  tooLarge: 'Photo upload exceeds the 15 MB size limit.',
};
const ALLOWED_FIGHTER_PHOTO_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp']);

export interface FighterPhotoUpload {
  buffer: Buffer;
  filename: string;
  mimetype: string;
}

type Row = Record<string, unknown>;

/**
 * A registration of a public Tournament of a public Event: the only entries a fighter's pages,
 * which span many Events, show — for everyone, the fighter's own dashboard included (rulings 163,
 * 164). The row must embed `tournaments(status, events(status, event_kind))`.
 */
const isPublicEntry = (row: Row): boolean => isPublicTournamentEmbed(row['tournaments']);

/** A Pool bout's pool round; a Pool phase with no round (an archive made before 0313) is round 1. */
const poolRoundOfPhase = (phase: Row | null | undefined): number | null =>
  phase?.['type'] === 'pool' ? ((phase['round'] as number | null) ?? 1) : null;

/** Completed matches shown inline on the profile "recent results" strip; the
 *  full history is behind the "show all matches" modal. */
const RECENT_COMPLETED_LIMIT = 5;

/**
 * Page size for GET /fighters. Matches the organiser directory's numbers.
 *
 * The list was previously unbounded: with no query it returned every
 * global_persons row plus a club embed for each, in one response.
 */
const DEFAULT_FIGHTER_PAGE = 24;
const MAX_FIGHTER_PAGE = 50;

/** Trigram floor for the directory search. Matches lookup_global_persons. */
const DIRECTORY_SIMILARITY_THRESHOLD = 0.2;

/**
 * The columns a directory-listing change writes (0187), or nothing.
 *
 * `listing_changed_at` is what distinguishes an untouched default from a choice
 * somebody actually made — without it, "listed" means the same thing whether
 * they agreed or never looked.
 */
function directoryListingUpdates(dto: {
  listedInDirectory?: boolean;
  searchIndexable?: boolean;
}): Record<string, unknown> {
  const updates: Record<string, unknown> = {};
  if (dto.listedInDirectory === undefined && dto.searchIndexable === undefined) return updates;

  if (dto.listedInDirectory !== undefined) {
    updates['listed_in_directory'] = dto.listedInDirectory;
    // Un-listing un-indexes. The CHECK would reject the row otherwise, and a
    // constraint violation on an un-listing surfaces as a 500 telling the user
    // their opt-out failed — when what they asked for is unambiguous.
    if (dto.listedInDirectory === false) updates['search_indexable'] = false;
  }
  if (dto.searchIndexable !== undefined && updates['search_indexable'] === undefined) {
    updates['search_indexable'] = dto.searchIndexable;
  }
  updates['listing_changed_at'] = new Date().toISOString();
  return updates;
}

/** One row of the public fighter directory. Built field by field, never spread. */
export interface PublicDirectoryFighter {
  id: string;
  slug: string;
  displayName: string;
  givenName: string;
  familyName: string;
  photoUrl: string | null;
  countryCode: string | null;
  clubName: string | null;
  clubSlug: string | null;
  weapons: string[];
}

/**
 * Every column a PUBLIC fighter read may return. An ALLOW-list.
 *
 * This replaces a deny-list — `select('*')` minus three `delete` calls — that
 * failed OPEN: any column added to `global_persons` shipped to anonymous
 * callers on the day it landed, and nobody had to decide that. The table has
 * grown eleven columns since that projection was written, `email` (0075) among
 * them; it stayed private only because someone remembered to name it in a
 * `delete`. An allow-list inverts the default, so a new column is invisible
 * here until someone adds it deliberately.
 *
 * Notably NOT here, and each for its own reason:
 *  - `email`, `claimed_by_user_id` — contact/account PII, never public. This
 *    list is what keeps them off the public profile; erasure also nulls
 *    `email` (GLOBAL_PERSON_NULLED).
 *  - `merged_into_id`, `deleted_at` — merge bookkeeping. The reads filter on
 *    them rather than publishing them.
 *  - `is_fighter` / `is_referee` / `is_workshop_participant` / `is_instructor`
 *    / `is_referee_event_managed` — role flags. No public surface renders them.
 *  - `created_at` / `updated_at` — when a row was typed into an import.
 *
 * Two columns are SELECTED but never emitted — the projection consumes them and
 * publishes something else:
 *  - `public_visibility` decides what to hide. Omitting it from the query would
 *    make the map `{}` for every fighter and silently republish every field
 *    anybody chose to hide.
 *  - `account_deleted_at` becomes the boolean `accountDeleted`. The profile page
 *    only branches on whether the account was erased; it never renders the date,
 *    so an exact erasure timestamp for a named person was more than any reader
 *    needed.
 *  - the four DIRECTORY_COLUMNS become the boolean `indexable`. The profile page
 *    needs one answer — may a search engine index this? — not the four inputs.
 *    Publishing them separately would tell any reader which of "not a fighter",
 *    "never claimed" and "opted out" applied to a named person, which is more
 *    than the question asks and none of a stranger's business.
 */
const PUBLIC_FIGHTER_EMITTED_FIELDS = [
  'id',
  'slug',
  'display_name',
  'given_name',
  'family_name',
  'club_id',
  'photo_url',
  'hema_ratings_id',
  // Everything from here down is visibility-gated (see VISIBILITY_FIELDS): it
  // must be SELECTED so the gate has something to withhold.
  'country_code',
  'gender_category',
  'date_of_birth',
  'bio',
  'alias',
  'website_url',
  'instagram_url',
  'youtube_url',
  'practicing_since_year',
] as const;

/** Read by the projection, never present in its output. */
const VISIBILITY_CONFIG_FIELD = 'public_visibility';
const ACCOUNT_ERASED_FIELD = 'account_deleted_at';

const PUBLIC_FIGHTER_COLUMNS = [
  ...PUBLIC_FIGHTER_EMITTED_FIELDS,
  VISIBILITY_CONFIG_FIELD,
  ACCOUNT_ERASED_FIELD,
  ...REACHABLE_COLUMNS,
  ...DIRECTORY_COLUMNS,
  // REACHABLE_COLUMNS repeats account_deleted_at; PostgREST tolerates a repeat
  // in the select list, and deduping here would hide which constant owns it.
].join(', ');

/**
 * Columns GET /global-persons returns to any authenticated caller.
 *
 * Scoped to what the three organiser pickers actually read — the participant
 * picker via `mapGlobalPersonSuggestion`, the referee picker and the workshop
 * picker. Nothing here is contact PII, so an organiser adding someone to their
 * event learns nothing they could not already see on the public profile.
 */
const GLOBAL_PERSON_PICKER_COLUMNS = [
  'id',
  'slug',
  'display_name',
  'given_name',
  'family_name',
  'club_id',
  'hema_ratings_id',
  'photo_url',
  'is_fighter',
  'is_referee',
  'is_workshop_participant',
  'is_instructor',
].join(', ');

/**
 * Added only for platform staff, who administer these records.
 *
 * `email` and `date_of_birth` are contact PII. `bio`, `gender_category` and
 * `country_code` are visibility-gated on the public profile
 * (see VISIBILITY_FIELDS) and this endpoint does NOT apply that gate, so
 * handing them to every signed-in caller would route around a fighter's own
 * choice to hide them. The super-admin console renders all five.
 */
const GLOBAL_PERSON_STAFF_COLUMNS = [
  'email',
  'date_of_birth',
  'bio',
  'gender_category',
  'country_code',
  'merged_into_id',
  'deleted_at',
].join(', ');

@Injectable()
export class FightersService {
  private readonly logger = new Logger(FightersService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly csvImport: CsvImportService,
    private readonly hemaRatings?: HemaRatingsService,
    // Optional like hemaRatings: provided by FightersModule, but tests may
    // construct the service without it — placement computation degrades to an
    // empty map rather than throwing.
    private readonly placement?: TournamentPlacementService,
    // Optional like the two above: only getBySlug needs it, and it degrades to
    // the existing 404 rather than throwing when absent.
    private readonly erasure?: ErasureService,
  ) {}

  // ── List ────────────────────────────────────────────────────────────────────

  /**
   * The signed-in people search (ruling 99). A profile known only through entries hidden from the
   * public is left out (ruling 174), and hidden ones do not crowd out the rest
   * (`firstPubliclyKnown`) — except for a platform admin, whose merge tool finds every profile
   * (ruling 174a). `offset` counts every row, hidden ones included.
   */
  async list(query: FighterQueryDto, opts: { everyProfile: boolean }) {
    const limit = Math.min(query.limit ?? DEFAULT_FIGHTER_PAGE, MAX_FIGHTER_PAGE);
    const offset = query.offset ?? 0;
    const read = (n: number) => this.readFighterPage(query, n, offset);
    if (opts.everyProfile) return read(limit);
    return firstPubliclyKnown({ supabase: this.supabase }, limit, read);
  }

  /** One read of the people search, `limit` rows from `offset`. */
  private async readFighterPage(
    query: FighterQueryDto,
    limit: number,
    offset: number,
  ): Promise<Array<Row & { id: string }>> {
    // Typo-tolerant search: when a free-text query is present (and we're not also
    // filtering by club), rank by trigram similarity via lookup_global_persons,
    // then hydrate full rows in that order. Falls back to ilike when the RPC is
    // unavailable or returns nothing.
    const term = query.q?.trim();
    if (term && term.length >= 2 && !query.club) {
      // The fuzzy branch honours `limit` but has no offset: lookup_global_persons
      // takes p_limit only, so page 2 of a fuzzy search is not expressible. The
      // directory's own RPC (search_public_fighters) is where that is fixed;
      // here the branch is a typo-tolerant first page, as it always was.
      const fuzzy = await this.fuzzySearchFighters(term, limit);
      if (fuzzy) return fuzzy as Array<Row & { id: string }>;
    }

    const q = this.buildFighterListQuery(query, limit, offset);

    const { data, error } = await q;
    if (error) throw new Error(`fighter search read failed: ${error.message}`);
    // Through `unknown`: supabase-js parses the select string at the TYPE level,
    // and the allow-list is joined at runtime, so it can only infer ParserError.
    // Same reason `listGlobalPersons` returns its rows untyped.
    return ((data ?? []) as unknown as Row[]).map(
      (row) => this.sanitizePublicFighter(row) as Row & { id: string },
    );
  }

  /** The non-fuzzy `list()` query: reachable rows, filtered, ordered, paged. */
  private buildFighterListQuery(query: FighterQueryDto, limit: number, offset: number) {
    // `!inner` ONLY when filtering by club.
    //
    // PostgREST applies `.eq('clubs.slug', …)` to the EMBEDDED resource unless
    // the embed is inner-joined. Without it every parent row still comes back —
    // just with `clubs: null` on the ones that did not match — so `?club=x`
    // returned the entire table with the filter silently doing nothing.
    //
    // It cannot be unconditional, because `!inner` is also an inner join: on an
    // unfiltered list it would drop every fighter who has no club, which is most
    // of an early roster.
    const clubEmbed = query.club ? 'clubs!inner(name, slug)' : 'clubs(name, slug)';

    let q = applyReachable(
      this.supabase.service
        .from('global_persons')
        .select(`${PUBLIC_FIGHTER_COLUMNS}, ${clubEmbed}`),
    )
      .order('family_name', { ascending: true })
      .order('given_name', { ascending: true })
      // Ends on the id: a longer read then starts with the shorter one (`firstPubliclyKnown`).
      .order('id', { ascending: true })
      // Unbounded before this: with no query at all, GET /fighters selected
      // every global_persons row and its club embed in one response.
      .range(offset, offset + limit - 1);

    if (query.q) {
      // Strip PostgREST meta-characters before interpolating into `.or(...)`.
      // Without this, a `,` / `(` / `)` in `q` can inject sibling filter
      // clauses that broaden the WHERE beyond the intended search.
      const safe = sanitizePostgrestFilterValue(query.q);
      if (safe) {
        q = q.or(
          `given_name.ilike.%${safe}%,family_name.ilike.%${safe}%,display_name.ilike.%${safe}%`,
        ) as typeof q;
      }
    }
    if (query.club) {
      // Sanitised like the free-text filter above: an exact-match value is
      // already encoded by supabase-js, but PostgREST meta-characters have no
      // business in a slug and a club slug is [a-z0-9-] anyway.
      q = q.eq('clubs.slug', sanitizePostgrestFilterValue(query.club)) as typeof q;
    }
    return q;
  }

  // ── Public directory ────────────────────────────────────────────────────────

  /**
   * The anonymous fighter directory behind GET /fighters/public.
   *
   * Deliberately NOT `list()`. That one answers a signed-in people search over
   * every global person; this one answers "who is publicly listed", and the two
   * sharing a method is how one quietly acquires the other's surface. Same
   * reasoning as /organizations/public.
   *
   * The directory predicate lives in the RPC, not here, so no caller can forget
   * it. This method's job is hydration: the RPC returns ids in rank order, and
   * the rows come back in one query plus one batched weapons query — never a
   * per-row lookup, which at 24 rows a page would be 25 round trips.
   */
  async listPublicDirectory(query: PublicFighterQueryDto): Promise<{
    items: PublicDirectoryFighter[];
    total: number;
  }> {
    const limit = Math.min(query.limit ?? DEFAULT_FIGHTER_PAGE, MAX_FIGHTER_PAGE);
    const offset = query.offset ?? 0;

    const { data, error } = await this.supabase.service.rpc('search_public_fighters', {
      p_query: query.q ?? null,
      p_country: query.country ?? null,
      p_weapon: query.weapon ?? null,
      p_sort: query.sort ?? 'name',
      p_dir: query.dir ?? 'asc',
      p_limit: limit,
      p_offset: offset,
      p_threshold: DIRECTORY_SIMILARITY_THRESHOLD,
      p_indexable_only: query.indexable ?? false,
    });

    // Degrade rather than throw: on a database that has not taken 0188 yet the
    // function does not exist, and an empty directory is a better public page
    // than a 500. Same posture as the other RPC callers in this service.
    if (error || !data) return { items: [], total: 0 };

    const ranked = data as Array<{ id: string; total: number | string }>;
    if (ranked.length === 0) return { items: [], total: 0 };

    const ids = ranked.map((r) => r.id);
    const total = Number(ranked[0]?.total ?? ids.length);
    return { items: await this.hydrateDirectoryRows(ids), total };
  }

  /**
   * Fetch and shape one page of directory rows, in the order the ids arrive.
   *
   * The ordering is the point: `.in()` returns rows in whatever order the
   * planner likes, and a directory sorted by relevance that arrives in table
   * order is not sorted at all.
   */
  private async hydrateDirectoryRows(ids: string[]): Promise<PublicDirectoryFighter[]> {
    const { data: rows } = await this.supabase.service
      .from('global_persons')
      .select(
        'id, slug, display_name, given_name, family_name, photo_url, country_code, public_visibility, clubs(name, slug)',
      )
      .in('id', ids);

    const byId = new Map(
      ((rows ?? []) as unknown as Row[]).map((row) => [row['id'] as string, row]),
    );
    const weaponsById = await readFighterWeaponNames(
      this.supabase.service,
      ids,
      DIRECTORY_WEAPONS_SHOWN,
    );

    const items: PublicDirectoryFighter[] = [];
    for (const id of ids) {
      const row = byId.get(id);
      if (!row) continue;
      // The visibility map still applies: someone who hid their nationality has
      // hidden it here too, not only on their profile page.
      const visible = this.sanitizePublicFighter(row);
      const club = row['clubs'] as { name?: string | null; slug?: string | null } | null;
      items.push({
        id,
        slug: String(visible['slug'] ?? ''),
        displayName: String(visible['display_name'] ?? ''),
        givenName: String(visible['given_name'] ?? ''),
        familyName: String(visible['family_name'] ?? ''),
        photoUrl: (visible['photo_url'] as string | null) ?? null,
        countryCode: (visible['country_code'] as string | null) ?? null,
        clubName: club?.name ?? null,
        clubSlug: club?.slug ?? null,
        weapons: weaponsById.get(id) ?? [],
      });
    }
    return items;
  }

  /** Trigram-ranked fighter search. Returns full rows (same shape as list())
   *  ordered by similarity, or null to signal the caller to fall back to ilike. */
  private async fuzzySearchFighters(term: string, limit: number): Promise<Row[] | null> {
    const { data, error } = await this.supabase.service.rpc('lookup_global_persons', {
      p_query: term,
      p_limit: limit,
      p_threshold: 0.2,
    });
    if (error || !data) return null; // pre-migration / RPC error → ilike fallback

    const ranked = data as Array<{ id: string }>;
    if (ranked.length === 0) return []; // ran cleanly, genuinely no matches

    const ids = ranked.map((r) => r.id);
    // The predicate is re-applied here, not trusted from the RPC. An id list is
    // not a promise about the rows behind it, and lookup_global_persons filters
    // on only two of the three columns — it has never excluded erased accounts.
    // Without this the fuzzy branch and the ilike branch return different row
    // sets for the same conceptual query, decided by the length of the term.
    const { data: rows, error: rowsError } = await applyReachable(
      this.supabase.service
        .from('global_persons')
        .select(`${PUBLIC_FIGHTER_COLUMNS}, clubs(name, slug)`),
    ).in('id', ids);
    if (rowsError) throw new Error(`fighter search read failed: ${rowsError.message}`);

    const order = new Map(ids.map((id, index) => [id, index]));
    return ((rows ?? []) as unknown as Row[])
      .sort((a, b) => (order.get(a['id'] as string) ?? 0) - (order.get(b['id'] as string) ?? 0))
      .map((row) => this.sanitizePublicFighter(row));
  }

  // ── Get by slug ──────────────────────────────────────────────────────────────

  async getBySlug(slug: string) {
    const { data, error } = await applyReachable(
      this.supabase.service
        .from('global_persons')
        .select(`${PUBLIC_FIGHTER_COLUMNS}, clubs(name, slug, city, country_code)`),
    )
      .eq('slug', slug)
      .maybeSingle();

    if (error) throw databaseFailed('the read of global_persons', error);
    if (!data) {
      // A slug retired by a super-admin anonymisation is GONE, not merely
      // absent. 410 is the correct semantic and search engines drop it faster
      // than a 404 — which is the point when the reason for anonymising was a
      // cached result carrying the person's name.
      if (this.erasure && (await this.erasure.isRetiredSlug(slug))) {
        throw new GoneException('This profile has been removed');
      }
      throw new NotFoundException(`Fighter "${slug}" not found`);
    }

    const row = data as unknown as Record<string, unknown>;
    if (await this.isHiddenProfile(row['id'] as string)) {
      throw new NotFoundException(`Fighter "${slug}" not found`);
    }
    const publicProfile = {
      ...(await this.withPublicProfileRelations(this.sanitizePublicFighter(row))),
      fightbook: await readPublicSparLine(this.supabase.service, row['id'] as string),
    };
    const hemaRatingsId = row['hema_ratings_id'] as string | null | undefined;
    if (!hemaRatingsId || !this.hemaRatings) return publicProfile;

    try {
      return {
        ...publicProfile,
        hemaRatings: await this.hemaRatings.getProfile(hemaRatingsId),
      };
    } catch (error) {
      if (error instanceof NotFoundException) {
        return {
          ...publicProfile,
          hemaRatings: null,
          hemaRatingsPending: true,
        };
      }
      throw error;
    }
  }

  /** Public HEMA rating time-series for the ranking-history chart. Empty when
   *  the fighter has no linked hema_ratings_id or the ratings service is absent,
   *  and for a profile known only through hidden entries, as for an unknown slug (rulings 174,
   *  176a: a draft entry that carried a HEMA Ratings id made the profile it links). */
  async getRatingHistoryBySlug(slug: string) {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id, hema_ratings_id')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw databaseFailed('the read of global_persons', error);
    const hemaRatingsId = (data as Row | null)?.['hema_ratings_id'] as string | null | undefined;
    if (!hemaRatingsId || !this.hemaRatings) return { series: [] };
    if (await this.isHiddenProfile((data as Row)['id'] as string)) return { series: [] };
    return { series: await this.hemaRatings.getRatingHistory(hemaRatingsId) };
  }

  /**
   * The profile a public fighter route names by slug: 404 for an unknown slug, and exactly the same
   * for a profile known only through entries hidden from the public (ruling 174). A failed read is
   * a 5xx, not a 400 carrying the database's words.
   */
  private async publicFighterIdBySlug(slug: string): Promise<string> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('slug', slug)
      .maybeSingle();
    if (error) throw new Error(`fighter read failed: ${error.message}`);
    const id = (data as Row | null)?.['id'] as string | undefined;
    if (!id || (await this.isHiddenProfile(id))) {
      throw new NotFoundException(`Fighter "${slug}" not found`);
    }
    return id;
  }

  /** Known only through entries hidden from the public (`publiclyKnownProfileIds`, ruling 174). */
  private async isHiddenProfile(id: string): Promise<boolean> {
    return !(await publiclyKnownProfileIds({ supabase: this.supabase }, [id])).has(id);
  }

  // ── Create ───────────────────────────────────────────────────────────────────

  async create(dto: CreateFighterDto) {
    const baseSlug = slugify(dto.displayName || `${dto.givenName}-${dto.familyName}`);
    const slug = `${baseSlug}-${Date.now().toString(36)}`;

    const { data, error } = await this.supabase.service
      .from('global_persons')
      .insert({
        slug,
        display_name: dto.displayName.trim(),
        given_name: dto.givenName.trim(),
        family_name: dto.familyName.trim(),
        club_id: dto.clubId ?? null,
        country_code: dto.countryCode?.toUpperCase() ?? null,
        hema_ratings_id: storedHemaRatingsId(dto.hemaRatingsId),
        photo_url: dto.photoUrl ?? null,
        bio: dto.bio ?? null,
        date_of_birth: dto.dateOfBirth ?? null,
        gender_category: dto.genderCategory ?? null,
        is_fighter: true,
        // A super admin's: public whatever its entries (ruling 176a).
        made_outside_roster: true,
      })
      .select('*')
      .single();

    if (error)
      throw hemaRatingsIdTaken(error) ?? databaseFailed('the write of global_persons', error);
    return data;
  }

  // ── Update ───────────────────────────────────────────────────────────────────

  async update(id: string, dto: UpdateFighterDto) {
    const updates: Record<string, unknown> = {};
    if (dto.givenName !== undefined) updates['given_name'] = dto.givenName.trim();
    if (dto.familyName !== undefined) updates['family_name'] = dto.familyName.trim();
    if (dto.displayName !== undefined) updates['display_name'] = dto.displayName.trim();
    if (dto.clubId !== undefined) updates['club_id'] = dto.clubId;
    if (dto.countryCode !== undefined) updates['country_code'] = dto.countryCode.toUpperCase();
    if (dto.hemaRatingsId !== undefined)
      updates['hema_ratings_id'] = storedHemaRatingsId(dto.hemaRatingsId);
    if (dto.photoUrl !== undefined) updates['photo_url'] = dto.photoUrl;
    if (dto.bio !== undefined) updates['bio'] = dto.bio;
    if (dto.dateOfBirth !== undefined) updates['date_of_birth'] = dto.dateOfBirth;
    if (dto.genderCategory !== undefined) updates['gender_category'] = dto.genderCategory;
    // Public-profile identity fields: trim and coerce blank → null so an emptied
    // input clears the column rather than storing '' (null-to-clear).
    if (dto.alias !== undefined) updates['alias'] = dto.alias?.trim() || null;
    if (dto.websiteUrl !== undefined) updates['website_url'] = dto.websiteUrl?.trim() || null;
    if (dto.instagramUrl !== undefined) updates['instagram_url'] = dto.instagramUrl?.trim() || null;
    if (dto.youtubeUrl !== undefined) updates['youtube_url'] = dto.youtubeUrl?.trim() || null;
    if (dto.practicingSinceYear !== undefined)
      updates['practicing_since_year'] = dto.practicingSinceYear ?? null;
    if (dto.publicVisibility !== undefined)
      updates['public_visibility'] = this.pickVisibilityKeys(dto.publicVisibility);

    Object.assign(updates, directoryListingUpdates(dto));
    updates['updated_at'] = new Date().toISOString();

    const { data, error } = await this.supabase.service
      .from('global_persons')
      .update(updates)
      .eq('id', id)
      .select('*')
      .single();

    if (error)
      throw hemaRatingsIdTaken(error) ?? databaseFailed('the write of global_persons', error);
    if (!data) throw new NotFoundException(`Fighter ${id} not found`);
    return data;
  }

  // ── Promote Person → Fighter ─────────────────────────────────────────────────

  async updateAsClaimedUser(id: string, dto: UpdateFighterDto, userId: string) {
    await this.assertFighterOwner(id, userId);
    return this.update(id, dto);
  }

  async listWeapons(activeOnly = false) {
    let query = this.supabase.service.from('weapon_catalog').select('*');
    if (activeOnly) query = query.eq('active', true);
    const { data, error } = await query.order('name', { ascending: true });

    if (error) throw new Error(`weapon catalogue read failed: ${error.message}`);
    return data ?? [];
  }

  async getMyProfile(userId: string) {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('*, clubs(name, slug, city, country_code)')
      .eq('claimed_by_user_id', userId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of global_persons', error);
    if (!data) throw new NotFoundException('No claimed Fighter profile linked to this account');

    const row = data as Row;
    return {
      ...row,
      dateOfBirth: (row['date_of_birth'] as string | null) ?? null,
      clubs: await this.applyMainClubFallback(
        userId,
        row,
        await this.getFighterClubLinks(String(row['id'])),
      ),
      weapons: await this.getFighterWeaponLinks(String(row['id'])),
      medals: await this.getFighterMedalLinks(String(row['id'])),
    };
  }

  /**
   * The fighter dashboard reads clubs from `fighter_clubs` only, but an
   * organiser sets a participant's club on the event-scoped `persons.club_id`
   * (and the global default lives on `global_persons.club_id`). When the user
   * has no `fighter_clubs` "main" row yet, synthesise one from
   * `global_persons.club_id` ?? the most-recent claimed `persons.club_id`, so
   * the organiser-entered "Main club" actually shows up.
   */
  private async applyMainClubFallback(userId: string, row: Row, clubs: Row[]): Promise<Row[]> {
    if (clubs.some((c) => (c['role'] as string) === 'main')) return clubs;

    // Best-effort: a failure here must never break loading the profile.
    try {
      let clubId = (row['club_id'] as string | null) ?? null;
      if (!clubId) {
        const { data } = await this.supabase.service
          .from('persons')
          .select('club_id, created_at')
          .eq('claimed_by_user_id', userId)
          .not('club_id', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();
        clubId = (data as { club_id: string | null } | null)?.club_id ?? null;
      }
      if (!clubId) return clubs;

      const { data: club } = await this.supabase.service
        .from('clubs')
        .select('id, slug, name, city, country_code')
        .eq('id', clubId)
        .maybeSingle();
      if (!club) return clubs;

      return [{ role: 'main', sort_order: 0, clubs: club }, ...clubs];
    } catch {
      return clubs;
    }
  }

  async updateMyProfile(userId: string, dto: UpdateMyFighterProfileDto) {
    await this.assertFighterOwner(dto.fighterId, userId);
    // Before anything is written: a refused weapon refuses the whole save (ruling 695).
    if (dto.weapons) await this.assertCatalogWeapons(dto.weapons.map((weapon) => weapon.weaponId));

    const mainClubId = dto.mainClub ? await this.resolveClubInput(dto.mainClub) : dto.clubId;
    const updateDto: UpdateFighterDto = {
      givenName: dto.givenName,
      familyName: dto.familyName,
      displayName: dto.displayName,
      clubId: mainClubId ?? undefined,
      countryCode: dto.countryCode,
      hemaRatingsId: dto.hemaRatingsId,
      photoUrl: dto.photoUrl,
      bio: dto.bio,
      dateOfBirth: dto.dateOfBirth,
      alias: dto.alias,
      websiteUrl: dto.websiteUrl,
      instagramUrl: dto.instagramUrl,
      youtubeUrl: dto.youtubeUrl,
      practicingSinceYear: dto.practicingSinceYear,
      genderCategory: dto.genderCategory,
      publicVisibility: dto.publicVisibility,
    };
    await this.update(dto.fighterId, updateDto);

    if (dto.secondaryClubs !== undefined || dto.previousClubs !== undefined || dto.mainClub) {
      await this.replaceFighterClubs(
        dto.fighterId,
        dto.mainClub,
        dto.secondaryClubs,
        dto.previousClubs,
      );
    }
    if (dto.weapons !== undefined) await this.replaceFighterWeapons(dto.fighterId, dto.weapons);
    if (dto.medals !== undefined) await this.replaceFighterMedals(dto.fighterId, dto.medals);

    return this.getMyProfile(userId);
  }

  // ── Profile photo ────────────────────────────────────────────────────────────

  /** Resolve the claimed user's global_persons id (throws if none linked). */
  private async resolveMyGlobalPersonId(userId: string): Promise<string> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id')
      .eq('claimed_by_user_id', userId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of global_persons', error);
    if (!data) throw new NotFoundException('No claimed Fighter profile linked to this account');
    return String((data as Row)['id']);
  }

  /**
   * Upload the claimed user's profile photo. Mirrors
   * OrganizationsService.uploadLogo (Fastify buffer → Supabase Storage →
   * same-origin path → save on the row), but writes to the dedicated
   * `fighter-photos` bucket at a 15 MB cap and stores the path on
   * `global_persons.photo_url`. We store a same-origin RELATIVE path (not
   * Supabase's absolute getPublicUrl) so the photo loads on every surface
   * that renders it — including the admin external-display popup, which is on
   * a different origin than the app the getPublicUrl would point at.
   */
  async uploadMyPhoto(userId: string, file: FighterPhotoUpload): Promise<{ url: string }> {
    const id = await this.resolveMyGlobalPersonId(userId);

    if (!file.buffer.length) throw new BadRequestException('No photo file uploaded.');
    if (!ALLOWED_FIGHTER_PHOTO_MIME_TYPES.has(file.mimetype)) {
      throw new BadRequestException('Photo upload must be a PNG, JPEG, or WebP image.');
    }

    await ensurePublicBucket(
      this.supabase.service.storage,
      FIGHTER_PHOTO_BUCKET,
      FIGHTER_PHOTO_MAX_BYTES,
      ALLOWED_FIGHTER_PHOTO_MIME_TYPES,
    );
    const extension =
      file.mimetype === 'image/png' ? 'png' : file.mimetype === 'image/webp' ? 'webp' : 'jpg';
    const path = `fighters/${id}/photo-${Date.now()}.${extension}`;

    const { error } = await this.supabase.service.storage
      .from(FIGHTER_PHOTO_BUCKET)
      .upload(path, file.buffer, { contentType: file.mimetype, upsert: true });
    if (error) throw storageFailed('the upload of a fighter photo', error);

    // Same-origin relative path — the IMG resolves to whichever admin/app
    // origin loaded the bundle, sidestepping the cross-origin app.${DOMAIN}
    // roundtrip Supabase's getPublicUrl would produce. Traefik routes
    // /storage/v1/* to supabase-storage on both origins. Mirrors
    // OrganizationsService.uploadLogo.
    const url = `/storage/v1/object/public/${FIGHTER_PHOTO_BUCKET}/${path}`;

    const { error: updateError } = await this.supabase.service
      .from('global_persons')
      .update({ photo_url: url, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (updateError) throw databaseFailed('the write of global_persons', updateError);

    return { url };
  }

  /** Clear the claimed user's profile photo (avatar falls back to initials). */
  async removeMyPhoto(userId: string): Promise<{ url: null }> {
    const id = await this.resolveMyGlobalPersonId(userId);
    const { error } = await this.supabase.service
      .from('global_persons')
      .update({ photo_url: null, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) throw databaseFailed('the write of global_persons', error);
    return { url: null };
  }

  async getMyDashboard(userId: string) {
    const profile = await this.getMyProfile(userId);
    const personId = String((profile as Row)['id']);
    return {
      profile,
      career: await this.getCareerForFighter(personId, {}, { includePenalties: true }),
      refereeStats: await this.getRefereeStatsForPerson(personId, true),
      // Per-weapon HEMA Ratings (rank + weighted rating) for the profile stats
      // tabs. Best-effort: a missing/unlinked id or an un-synced fighter must
      // never break dashboard load — mirror getBySlug's NotFound handling.
      hemaRatings: await this.getHemaRatingsForProfile(profile as Row),
    };
  }

  /** Resolve a fighter's HEMA Ratings profile (or null) from their linked
   *  `hema_ratings_id`, swallowing the not-found/un-synced case. */
  private async getHemaRatingsForProfile(profile: Row) {
    const hemaRatingsId = profile['hema_ratings_id'] as string | null | undefined;
    if (!hemaRatingsId || !this.hemaRatings) return null;
    try {
      return await this.hemaRatings.getProfile(hemaRatingsId);
    } catch (error) {
      if (error instanceof NotFoundException) return null;
      throw error;
    }
  }

  async getMyRefereeStats(userId: string) {
    const profile = await this.getMyProfile(userId);
    const personId = String((profile as Row)['id']);
    return this.getRefereeStatsForPerson(personId, true);
  }

  async listMatchesPaginated(
    slugOrId: string,
    opts: { limit: number; offset: number; eventId?: string; year?: number },
  ): Promise<{ items: MatchSummary[]; total: number }> {
    // Resolve to fighter id. A hidden profile answers as an unknown one (ruling 174): by slug a 404,
    // by id no bout — else a withdrawn public entry of hers would list its bouts.
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slugOrId);
    if (isUuid && (await this.isHiddenProfile(slugOrId))) return { items: [], total: 0 };
    const fighterId = isUuid ? slugOrId : await this.publicFighterIdBySlug(slugOrId);

    // Fetch all registrations for this fighter. registrations has no
    // global_person_id (legacy fighter_id dropped in 0083) — walk through
    // person_id → persons.global_person_id.
    const { data: regData, error: regError } = await this.supabase.service
      .from('registrations')
      .select(
        `id, tournament_id, persons!inner(global_person_id), tournaments(id, name, weapon, status, events(id, name, slug, start_date, end_date, status, event_kind))`,
      )
      .eq('persons.global_person_id', fighterId);
    if (regError) throw databaseFailed('the read of registrations', regError);

    const registrations = ((regData ?? []) as Row[]).filter(isPublicEntry);
    if (registrations.length === 0) return { items: [], total: 0 };

    const regById = new Map<string, Row>();
    for (const reg of registrations) {
      regById.set(String(reg['id']), reg);
    }
    const registrationIds = registrations.map((r) => String(r['id']));

    // Build match query
    let matchQ = this.supabase.service
      .from('matches')
      .select(
        'id, status, scheduled_at, created_at, red_registration_id, blue_registration_id, winner_registration_id, end_reason, red_score, blue_score, phases(tournament_id)',
        { count: 'exact' },
      )
      .or(
        `red_registration_id.in.(${registrationIds.join(',')}),blue_registration_id.in.(${registrationIds.join(',')})`,
      )
      .neq('status', 'scheduled');

    if (opts.eventId) {
      // filter by checking if the registration's tournament belongs to this event
      const eventRegIds = registrations
        .filter((r) => {
          const t = r['tournaments'] as Row | null;
          const e = t?.['events'] as Row | null;
          return e && String(e['id']) === opts.eventId;
        })
        .map((r) => String(r['id']));
      if (eventRegIds.length === 0) return { items: [], total: 0 };
      matchQ = matchQ.or(
        `red_registration_id.in.(${eventRegIds.join(',')}),blue_registration_id.in.(${eventRegIds.join(',')})`,
      ) as typeof matchQ;
    }

    if (opts.year) {
      const yearStr = String(opts.year);
      // Filter by scheduled_at year or event start_date year
      const yearRegIds = registrations
        .filter((r) => {
          const t = r['tournaments'] as Row | null;
          const e = t?.['events'] as Row | null;
          const startDate = (e?.['start_date'] as string | null) ?? null;
          return startDate?.startsWith(yearStr);
        })
        .map((r) => String(r['id']));
      if (yearRegIds.length === 0) return { items: [], total: 0 };
      matchQ = matchQ.or(
        `red_registration_id.in.(${yearRegIds.join(',')}),blue_registration_id.in.(${yearRegIds.join(',')})`,
      ) as typeof matchQ;
    }

    matchQ = matchQ
      .order('scheduled_at', { ascending: false, nullsFirst: false })
      .order('created_at', { ascending: false })
      .range(opts.offset, opts.offset + opts.limit - 1);

    const { data: matchData, error: matchError, count } = await matchQ;
    if (isPastTheEnd(matchError)) return { items: [], total: 0 };
    if (matchError) throw databaseFailed('the read of matches', matchError);

    // Fetch opponent names for all registrations involved
    const opponentRegIds = new Set<string>();
    for (const match of (matchData ?? []) as Row[]) {
      const redId = (match['red_registration_id'] as string | null) ?? null;
      const blueId = (match['blue_registration_id'] as string | null) ?? null;
      // The opponent is the registration NOT owned by this fighter
      if (redId && !regById.has(redId)) opponentRegIds.add(redId);
      if (blueId && !regById.has(blueId)) opponentRegIds.add(blueId);
    }

    const opponentNames = new Map<string, string>();
    if (opponentRegIds.size > 0) {
      const { data: oppData } = await this.supabase.service
        .from('registrations')
        // 0083 retired registrations.fighter_id (and there never was
        // a registrations.global_person_id — the original projection
        // was a copy-paste typo). Walk through persons.
        .select('id, persons(global_persons(display_name))')
        .in('id', [...opponentRegIds]);
      for (const row of (oppData ?? []) as Row[]) {
        const person = row['persons'] as Row | null;
        const gp = person?.['global_persons'] as Row | null;
        opponentNames.set(String(row['id']), String(gp?.['display_name'] ?? ''));
      }
    }

    const items: MatchSummary[] = ((matchData ?? []) as Row[]).map((match) => {
      const redId = (match['red_registration_id'] as string | null) ?? null;
      const blueId = (match['blue_registration_id'] as string | null) ?? null;
      const myRegId = regById.has(redId ?? '') ? redId : blueId;
      const oppRegId = regById.has(redId ?? '') ? blueId : redId;
      const myReg = myRegId ? regById.get(myRegId) : null;
      const tournament = (myReg?.['tournaments'] as Row | null) ?? null;
      const event = (tournament?.['events'] as Row | null) ?? null;
      const winnerRegId = (match['winner_registration_id'] as string | null) ?? null;
      const myScore =
        myRegId === redId ? Number(match['red_score'] ?? 0) : Number(match['blue_score'] ?? 0);
      const oppScore =
        myRegId === redId ? Number(match['blue_score'] ?? 0) : Number(match['red_score'] ?? 0);

      // The list holds every bout that started, running and voided ones too: only a finished one
      // has a result. A running bout used to read W for whoever led.
      const outcome =
        match['status'] === 'completed'
          ? deriveMatchOutcome(
              {
                winnerSideId: winnerRegId,
                redSideId: redId,
                blueSideId: blueId,
                endReason: (match['end_reason'] as string | null) ?? null,
              },
              myRegId === redId ? 'red' : 'blue',
            )
          : null;

      const phase = match['phases'] as Row | null;
      return {
        id: String(match['id']),
        matchScheduledAt: (match['scheduled_at'] as string | null) ?? null,
        eventId: String(event?.['id'] ?? ''),
        eventName: String(event?.['name'] ?? ''),
        eventSlug: String(event?.['slug'] ?? ''),
        eventDate: String(event?.['start_date'] ?? event?.['end_date'] ?? ''),
        tournamentId: String(tournament?.['id'] ?? phase?.['tournament_id'] ?? ''),
        tournamentName: String(tournament?.['name'] ?? ''),
        weapon: String(tournament?.['weapon'] ?? ''),
        opponentName: oppRegId ? (opponentNames.get(oppRegId) ?? '') : '',
        ourScore: myScore,
        opponentScore: oppScore,
        outcome,
        status: String(match['status']),
      };
    });

    return { items, total: count ?? 0 };
  }

  async getCareerBySlug(slug: string, query: { year?: string; weapon?: string } = {}) {
    return this.getCareerForFighter(await this.publicFighterIdBySlug(slug), query);
  }

  async getRefereeStatsBySlug(slug: string) {
    return this.getRefereeStatsForPerson(await this.publicFighterIdBySlug(slug), false);
  }

  async getCareerForFighter(
    fighterId: string,
    query: { year?: string; weapon?: string } = {},
    opts: { includePenalties?: boolean } = {},
  ) {
    const registrations = await this.fetchCareerRegistrations(fighterId, query);
    const registrationIds = registrations.map((registration) => registration.id);
    const matches =
      registrationIds.length > 0 ? await this.fetchCareerMatches(registrationIds) : [];
    const exchanges =
      matches.length > 0 ? await this.fetchCareerExchanges(matches.map((match) => match.id)) : [];
    const leagueRankings = await this.fetchCareerLeagueRankings(fighterId);
    // Only rank tournaments the fighter actually fought a completed match in.
    // Registration alone isn't enough (nothing to place), and this bounds the
    // per-tournament bracket/standings fetches below to real participation.
    const foughtRegistrationIds = new Set(
      matches
        .filter((match) => match.status === 'completed')
        .flatMap((match) => [match.redRegistrationId, match.blueRegistrationId])
        .filter((id): id is string => id != null),
    );
    const placementByRegistrationId = await this.computeTournamentPlacements(
      registrations.filter((registration) => foughtRegistrationIds.has(registration.id)),
    );
    // Cards received are private — only fetched for the fighter's own dashboard,
    // never the public `/fighters/:slug` career projection.
    const penalties =
      opts.includePenalties && registrationIds.length > 0
        ? await this.fetchFighterPenalties(registrationIds)
        : undefined;
    // Protests made are private too, on the same terms (ruling 846).
    const protests =
      opts.includePenalties && registrationIds.length > 0
        ? await this.fetchFighterProtests(registrationIds)
        : undefined;

    return buildFighterCareer({
      fighterId,
      registrations,
      matches,
      exchanges,
      leagueRankings,
      placementByRegistrationId,
      penalties,
      protests,
    });
  }

  /**
   * For each tournament the fighter competed in, look up their final placement
   * from the shared `TournamentPlacementService` — the SAME `computeFinalRanking`
   * the public tournament page and league scoring use, so the number on the
   * profile matches the bracket. Best-effort per tournament: a failing lookup
   * leaves that placement unset rather than breaking dashboard load. The service
   * is optional (absent in some unit tests → no placements).
   *
   * Callers pass only registrations the fighter actually fought in. Whether a
   * placement is *awarded* turns on the tournament being decided (the service
   * returns `decided:false` until the Final is settled), never on
   * `tournaments.status`: a Tournament also completes when its Event does (ruling 892), whatever
   * its bracket holds, so its status is no proof that a placement is decided.
   */
  private async computeTournamentPlacements(
    registrations: CareerRegistrationInput[],
  ): Promise<Map<string, TournamentPlacement>> {
    const placements = new Map<string, TournamentPlacement>();
    if (!this.placement) return placements;

    // Per-build memo — a fighter's registrations cluster onto a handful of
    // tournaments, so fetch each tournament's full-field placement once.
    const byTournament = new Map<string, Map<string, TournamentPlacement>>();
    for (const registration of registrations) {
      let byRegistrationId = byTournament.get(registration.tournamentId);
      if (!byRegistrationId) {
        try {
          const result = await this.placement.getTournamentPlacements(registration.tournamentId);
          byRegistrationId = result.byEntrantId;
        } catch {
          // A single tournament's bracket/standings failing must never break the
          // whole career dashboard — skip and move on.
          byRegistrationId = new Map<string, TournamentPlacement>();
        }
        byTournament.set(registration.tournamentId, byRegistrationId);
      }
      // Keyed by side: a Registration id is the side key of a Fighter. No Registration is ever in
      // a team Tournament (0281 `entrant_kind_holds`), so a career never meets a team placement.
      const placement = byRegistrationId.get(registration.id);
      if (placement) placements.set(registration.id, placement);
    }
    return placements;
  }

  async promote(dto: PromoteFighterDto, claimedUserId: string) {
    // Verify the claimed user owns this Person
    const { data: person, error: personError } = await this.supabase.service
      .from('persons')
      .select('id, given_name, family_name, email, club_id, claimed_by_user_id, global_person_id')
      .eq('id', dto.personId)
      .maybeSingle();

    if (personError || !person) {
      throw new NotFoundException(`Person ${dto.personId} not found`);
    }

    const p = person as {
      id: string;
      given_name: string;
      family_name: string;
      email: string;
      club_id: string | null;
      claimed_by_user_id: string | null;
      global_person_id: string | null;
    };

    if (p.claimed_by_user_id !== claimedUserId) {
      throw new ForbiddenException('You can only promote your own Person profile to a Fighter');
    }

    if (p.global_person_id) return this.ownLinkedFighter(p.global_person_id, claimedUserId);

    const fighter = await this.newOrOwnFighter(p, claimedUserId);

    // Link Person → Fighter
    const { error: linkError } = await this.supabase.service
      .from('persons')
      .update({ global_person_id: (fighter as { id: string }).id })
      .eq('id', dto.personId);
    if (linkError) throw databaseFailed('the write of persons', linkError);

    return fighter;
  }

  /**
   * The new global Fighter of a claimed Person. An account has one profile (0063): when it has one
   * already (an earlier press made it, and its link was not written), its own live one is the answer.
   */
  private async newOrOwnFighter(
    p: { given_name: string; family_name: string; club_id: string | null },
    claimedUserId: string,
  ) {
    const displayName = `${p.given_name} ${p.family_name}`;
    const { data: fighter, error } = await this.supabase.service
      .from('global_persons')
      .insert({
        slug: `${slugify(displayName)}-${Date.now().toString(36)}`,
        display_name: displayName,
        given_name: p.given_name,
        family_name: p.family_name,
        club_id: p.club_id,
        claimed_by_user_id: claimedUserId,
        is_fighter: true,
      })
      .select('*')
      .single();
    if (fighter) return fighter;

    if (isUniqueViolation(error, 'global_persons_claimed_by_user_id_uk')) {
      const { data: own, error: ownError } = await applyReachable(
        this.supabase.service
          .from('global_persons')
          .select('*')
          .eq('claimed_by_user_id', claimedUserId),
      ).maybeSingle();
      if (ownError) throw databaseFailed('the read of global_persons', ownError);
      if (own) return own;
    }
    throw databaseFailed('the write of global_persons', error ?? {});
  }

  /**
   * The Fighter profile a claimed Person is already linked to, only when it is
   * the caller's own. Claiming a roster row does not hand over the profile the
   * row is linked to (ruling 40): an organiser can link a row to anyone's
   * profile, so owning the row proves nothing about it.
   */
  private async ownLinkedFighter(globalPersonId: string, claimedUserId: string) {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('*')
      .eq('id', globalPersonId)
      .maybeSingle();
    if (error) throw new ServiceUnavailableException('Could not read the Fighter profile');
    if (
      (data as { claimed_by_user_id?: string | null } | null)?.claimed_by_user_id !== claimedUserId
    ) {
      throw new ForbiddenException(
        'This Person is linked to a Fighter profile this account has not claimed',
      );
    }
    return data;
  }

  /**
   * Project a global_persons row for public consumption. Applied to every
   * public read (getBySlug, list, fuzzy search).
   *
   * Two gates, in order:
   *  1. COPY the allow-listed columns across. This used to spread the whole row
   *     and `delete` three keys, which meant the function's output was defined
   *     by what the caller happened to pass in — so every new column was public
   *     by default and the projection could not be reasoned about in isolation.
   *     Building the result instead of pruning it makes the set of public
   *     fields a property of this file.
   *  2. Apply the fighter's own `public_visibility` map on top, dropping any
   *     column they marked hidden. Defaults: everything public except
   *     date_of_birth and gender_category (ruling 1318).
   *
   * The `clubs(...)` embed and the relations added by
   * `withPublicProfileRelations` are attached by the caller, AFTER this runs.
   */
  private sanitizePublicFighter(row: Row): Row {
    const out: Row = {};
    for (const field of PUBLIC_FIGHTER_EMITTED_FIELDS) {
      if (field in row) out[field] = row[field];
    }
    // PostgREST returns an embed under its relation name, which is not a column
    // and so is not in the allow-list. Carry it through when the query asked for
    // it; the embed itself is column-scoped at the call site.
    if ('clubs' in row) out['clubs'] = row['clubs'];
    // Derived, not copied: the reader needs to know the account was erased, not
    // when, and needs one indexing answer rather than the four inputs to it.
    // See PUBLIC_FIGHTER_COLUMNS.
    out['accountDeleted'] = row[ACCOUNT_ERASED_FIELD] != null;
    out['indexable'] = isIndexable(row as DirectoryRow);

    for (const key of Object.keys(VISIBILITY_FIELDS) as VisibilityField[]) {
      if (isFieldPublic(row[VISIBILITY_CONFIG_FIELD], key)) continue;
      for (const col of VISIBILITY_FIELDS[key].columns) delete out[col];
    }
    return out;
  }

  /** Keep only known visibility keys with boolean values before persisting. */
  private pickVisibilityKeys(input: Record<string, unknown>): Record<string, boolean> {
    const out: Record<string, boolean> = {};
    for (const key of Object.keys(VISIBILITY_FIELDS)) {
      if (typeof input[key] === 'boolean') out[key] = input[key] as boolean;
    }
    return out;
  }

  private async withPublicProfileRelations(row: Row): Promise<Row> {
    const id = String(row['id']);
    return {
      ...row,
      clubs: await this.getFighterClubLinks(id),
      weapons: await this.getFighterWeaponLinks(id),
      // Manual/imported podiums are publicly readable (RLS grants SELECT); surface
      // them by slug so the shared stats panel shows the same medals as /me. Returns
      // [] gracefully if the fighter_manual_medals table isn't present yet.
      medals: await this.getFighterMedalLinks(id),
      // Live + recent completed matches for the profile's "recent results" strip.
      recentMatches: await this.getRecentMatchesForProfile(id),
    };
  }

  /** Recent live + completed matches for the public profile "recent results"
   *  strip. Test-event matches are excluded (career-consistent), and completed
   *  matches are capped at a small preview — the full history lives behind the
   *  "show all matches" modal (getPaginatedMatches). Each match carries the
   *  winner-aware outcome so a draw is never mislabelled as a loss. */
  private async getRecentMatchesForProfile(fighterId: string): Promise<ProfileRecentMatch[]> {
    // registrations has no global_person_id (dropped in 0083) — walk through
    // person_id → persons.global_person_id, as the paginated match path does.
    const { data: regData, error: regError } = await this.supabase.service
      .from('registrations')
      .select(
        'id, persons!inner(global_person_id), tournaments(status, events(id, name, slug, status, event_kind))',
      )
      .eq('persons.global_person_id', fighterId);
    if (regError || !regData) return [];

    const registrations = (regData as Row[]).filter((reg) => {
      const tournament = reg['tournaments'] as Row | null;
      const event = tournament?.['events'] as Row | null;
      return isPublicEntry(reg) && countsTowardStats(asEventKind(event?.['event_kind']));
    });
    if (registrations.length === 0) return [];

    const regById = new Map<string, Row>();
    const ownRegistrationIds = new Set<string>();
    for (const reg of registrations) {
      const regId = String(reg['id']);
      regById.set(regId, reg);
      ownRegistrationIds.add(regId);
    }

    const ids = [...ownRegistrationIds].join(',');
    const orFilter = `red_registration_id.in.(${ids}),blue_registration_id.in.(${ids})`;
    const columns =
      'id, status, scheduled_at, created_at, match_number_label, red_registration_id, blue_registration_id, winner_registration_id, end_reason, red_score, blue_score, ' +
      ROUND_CODE_INPUTS;

    // Running matches (usually 0–1) plus the most recent completed ones.
    const [liveRes, completedRes] = await Promise.all([
      this.supabase.service.from('matches').select(columns).or(orFilter).eq('status', 'running'),
      this.supabase.service
        .from('matches')
        .select(columns)
        .or(orFilter)
        .eq('status', 'completed')
        .order('scheduled_at', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false })
        .limit(RECENT_COMPLETED_LIMIT),
    ]);

    // `columns` is built, not a literal, so supabase-js cannot type the rows: read them as Row.
    const matchRows = [
      ...((liveRes.data ?? []) as unknown as Row[]),
      ...((completedRes.data ?? []) as unknown as Row[]),
    ];
    if (matchRows.length === 0) return [];

    // Opponent display names — the registration NOT owned by this fighter.
    const opponentRegIds = new Set<string>();
    for (const match of matchRows) {
      const redId = (match['red_registration_id'] as string | null) ?? null;
      const blueId = (match['blue_registration_id'] as string | null) ?? null;
      if (redId && !ownRegistrationIds.has(redId)) opponentRegIds.add(redId);
      if (blueId && !ownRegistrationIds.has(blueId)) opponentRegIds.add(blueId);
    }
    const opponentNames = new Map<string, string>();
    if (opponentRegIds.size > 0) {
      const { data: oppData } = await this.supabase.service
        .from('registrations')
        .select('id, persons(global_persons(display_name))')
        .in('id', [...opponentRegIds]);
      for (const row of (oppData ?? []) as Row[]) {
        const person = row['persons'] as Row | null;
        const gp = person?.['global_persons'] as Row | null;
        opponentNames.set(String(row['id']), String(gp?.['display_name'] ?? ''));
      }
    }

    return matchRows.map((match) => {
      const redId = (match['red_registration_id'] as string | null) ?? null;
      const blueId = (match['blue_registration_id'] as string | null) ?? null;
      // Event context comes from the fighter's OWN registration on this match.
      const myRegId = redId && ownRegistrationIds.has(redId) ? redId : blueId;
      const myReg = myRegId ? regById.get(myRegId) : null;
      const tournament = (myReg?.['tournaments'] as Row | null) ?? null;
      const event = (tournament?.['events'] as Row | null) ?? null;
      const rowInput: RecentMatchRow = {
        id: String(match['id']),
        status: String(match['status']),
        scheduledAt: (match['scheduled_at'] as string | null) ?? null,
        roundCode: roundCodeFromMatchRow(match),
        redRegistrationId: redId,
        blueRegistrationId: blueId,
        winnerRegistrationId: (match['winner_registration_id'] as string | null) ?? null,
        endReason: (match['end_reason'] as string | null) ?? null,
        redScore: Number(match['red_score'] ?? 0),
        blueScore: Number(match['blue_score'] ?? 0),
        eventName: String(event?.['name'] ?? ''),
        eventSlug: String(event?.['slug'] ?? ''),
      };
      return buildProfileRecentMatch(rowInput, ownRegistrationIds, opponentNames);
    });
  }

  private async assertFighterOwner(fighterId: string, userId: string): Promise<void> {
    const { data, error } = await this.supabase.service
      .from('global_persons')
      .select('id, claimed_by_user_id')
      .eq('id', fighterId)
      .maybeSingle();

    if (error) throw databaseFailed('the read of global_persons', error);
    if (!data) throw new NotFoundException(`Fighter ${fighterId} not found`);
    if ((data as Row)['claimed_by_user_id'] !== userId) {
      throw new ForbiddenException('You can only edit your own Fighter profile');
    }
  }

  private async getFighterClubLinks(fighterId: string) {
    const { data, error } = await this.supabase.service
      .from('fighter_clubs')
      .select('role, sort_order, clubs(id, slug, name, city, country_code)')
      .eq('global_person_id', fighterId)
      .order('sort_order', { ascending: true });

    if (error) return [];
    return data ?? [];
  }

  private async getFighterWeaponLinks(fighterId: string) {
    const { data, error } = await this.supabase.service
      .from('fighter_weapons')
      .select('favorite, sort_order, level, style, weapon_catalog(id, slug, name)')
      .eq('global_person_id', fighterId)
      .order('favorite', { ascending: false })
      .order('sort_order', { ascending: true });

    if (error) return [];
    return data ?? [];
  }

  private async getFighterMedalLinks(fighterId: string) {
    const { data, error } = await this.supabase.service
      .from('fighter_manual_medals')
      .select('competition, year, rank, weapon')
      .eq('global_person_id', fighterId)
      .order('year', { ascending: false })
      .order('sort_order', { ascending: true });

    if (error) return [];
    return data ?? [];
  }

  private async resolveClubInput(input: {
    clubId?: string;
    clubName?: string;
  }): Promise<string | null> {
    if (input.clubId) return input.clubId;
    const name = input.clubName?.trim();
    if (!name) return null;

    const { data: existing } = await this.supabase.service
      .from('clubs')
      .select('id')
      .ilike('name', name)
      .maybeSingle();
    if (existing) return String((existing as Row)['id']);

    const slug = `${slugify(name)}-${Date.now().toString(36)}`;
    const { data, error } = await this.supabase.service
      .from('clubs')
      .insert({ name, slug, unverified: 'true' })
      .select('id')
      .single();
    if (error) throw databaseFailed('the write of clubs', error);
    return String((data as Row)['id']);
  }

  private async replaceFighterClubs(
    fighterId: string,
    mainClub?: { clubId?: string; clubName?: string },
    secondaryClubs: Array<{ clubId?: string; clubName?: string }> = [],
    previousClubs: Array<{ clubId?: string; clubName?: string }> = [],
  ): Promise<void> {
    await this.supabase.service.from('fighter_clubs').delete().eq('global_person_id', fighterId);
    const rows: Row[] = [];
    const add = async (
      role: 'main' | 'secondary' | 'previous',
      input: { clubId?: string; clubName?: string } | undefined,
      sortOrder: number,
    ) => {
      if (!input) return;
      const clubId = await this.resolveClubInput(input);
      if (!clubId) return;
      rows.push({ global_person_id: fighterId, club_id: clubId, role, sort_order: sortOrder });
    };

    await add('main', mainClub, 0);
    for (const [index, club] of secondaryClubs.entries()) await add('secondary', club, index);
    for (const [index, club] of previousClubs.entries()) await add('previous', club, index);
    if (rows.length === 0) return;

    const { error } = await this.supabase.service.from('fighter_clubs').insert(rows);
    if (error) throw databaseFailed('the write of fighter_clubs', error);
  }

  /**
   * Refuses an id that is not in the catalog (ruling 695), and one given twice (the unique pair
   * would fail the insert after the delete).
   */
  private async assertCatalogWeapons(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException('Pick each weapon once');
    }
    const { data, error } = await this.supabase.service
      .from('weapon_catalog')
      .select('id')
      .in('id', ids);
    if (error) throw new Error(`weapon catalogue read failed: ${error.message}`);
    const known = new Set(((data ?? []) as Row[]).map((row) => String(row['id'])));
    if (ids.some((id) => !known.has(id))) {
      throw new BadRequestException('Pick a weapon from the list');
    }
  }

  /** The ids were checked against the catalog before the save wrote anything (ruling 695). */
  private async replaceFighterWeapons(
    fighterId: string,
    weapons: Array<{
      weaponId: string;
      favorite?: boolean;
      level?: 'just_for_fun' | 'beginner' | 'intermediate' | 'advanced' | null;
      style?: string | null;
    }>,
  ): Promise<void> {
    await this.supabase.service.from('fighter_weapons').delete().eq('global_person_id', fighterId);
    const rows: Row[] = weapons.map((weapon, index) => ({
      global_person_id: fighterId,
      weapon_id: weapon.weaponId,
      favorite: Boolean(weapon.favorite),
      level: weapon.level ?? null,
      style: weapon.style?.trim() || null,
      sort_order: index,
    }));
    if (rows.length === 0) return;
    const { error } = await this.supabase.service.from('fighter_weapons').insert(rows);
    if (error) throw databaseFailed('the write of fighter_weapons', error);
  }

  private async replaceFighterMedals(
    fighterId: string,
    medals: Array<{ competition: string; year: number; rank: number; weapon: string }>,
  ): Promise<void> {
    await this.supabase.service
      .from('fighter_manual_medals')
      .delete()
      .eq('global_person_id', fighterId);
    const rows: Row[] = medals.map((medal, index) => ({
      global_person_id: fighterId,
      competition: medal.competition,
      year: medal.year,
      rank: medal.rank,
      weapon: medal.weapon,
      sort_order: index,
    }));
    if (rows.length === 0) return;
    const { error } = await this.supabase.service.from('fighter_manual_medals').insert(rows);
    if (error) throw databaseFailed('the write of fighter_manual_medals', error);
  }

  private async fetchCareerRegistrations(
    fighterId: string,
    query: { year?: string; weapon?: string },
  ): Promise<CareerRegistrationInput[]> {
    let request = this.supabase.service
      .from('registrations')
      .select(
        `
        id, tournament_id, status,
        persons!inner ( global_person_id ),
        tournaments (
          id, name, slug, status, weapon,
          events ( id, name, slug, status, start_date, end_date, event_kind )
        )
      `,
      )
      // registrations has no global_person_id (legacy fighter_id dropped in 0083);
      // identity flows through person_id → persons.global_person_id.
      .eq('persons.global_person_id', fighterId);
    if (query.weapon) request = request.eq('tournaments.weapon', query.weapon) as typeof request;

    const { data, error } = await request;
    if (error) throw databaseFailed('the read of registrations', error);

    return (
      ((data ?? []) as Row[])
        // Only STANDARD results of public Tournaments count toward a career —
        // test events are dry runs, club events internal, a draft unannounced
        // (rulings 163, 164: the fighter's own dashboard too). Filtering cascades:
        // matches, placements and "upcoming" derive from this set.
        .filter((row) => {
          const tournament = row['tournaments'] as Row | null;
          const event = tournament?.['events'] as Row | null;
          return isPublicEntry(row) && countsTowardStats(asEventKind(event?.['event_kind']));
        })
        .map((row) => {
          const tournament = row['tournaments'] as Row | null;
          const event = tournament?.['events'] as Row | null;
          return {
            id: String(row['id']),
            tournamentId: String(tournament?.['id'] ?? row['tournament_id']),
            tournamentName: String(tournament?.['name'] ?? ''),
            tournamentSlug: String(tournament?.['slug'] ?? ''),
            tournamentStatus: String(tournament?.['status'] ?? ''),
            weapon: (tournament?.['weapon'] as string | null) ?? null,
            eventId: String(event?.['id'] ?? ''),
            eventName: String(event?.['name'] ?? ''),
            eventSlug: String(event?.['slug'] ?? ''),
            eventStatus: String(event?.['status'] ?? ''),
            eventStartDate: (event?.['start_date'] as string | null) ?? null,
            eventEndDate: (event?.['end_date'] as string | null) ?? null,
          } satisfies CareerRegistrationInput;
        })
        .filter(
          (registration) => !query.year || registration.eventStartDate?.startsWith(query.year),
        )
    );
  }

  private async fetchCareerMatches(registrationIds: string[]): Promise<CareerMatchInput[]> {
    const { data, error } = await this.supabase.service
      .from('matches')
      .select(
        'id, phase_id, status, red_registration_id, blue_registration_id, winner_registration_id, end_reason, red_score, blue_score, scheduled_at, match_number_label, phases(tournament_id)',
      )
      .or(
        `red_registration_id.in.(${registrationIds.join(',')}),blue_registration_id.in.(${registrationIds.join(',')})`,
      );
    if (error) throw databaseFailed('the read of matches', error);

    return ((data ?? []) as Row[]).map((row) => {
      const phase = row['phases'] as Row | null;
      const redId = (row['red_registration_id'] as string | null) ?? null;
      const blueId = (row['blue_registration_id'] as string | null) ?? null;
      return {
        id: String(row['id']),
        tournamentId: String(phase?.['tournament_id'] ?? ''),
        status: String(row['status']),
        redRegistrationId: redId,
        blueRegistrationId: blueId,
        winnerRegistrationId: (row['winner_registration_id'] as string | null) ?? null,
        endReason: (row['end_reason'] as string | null) ?? null,
        redScore: Number(row['red_score'] ?? 0),
        blueScore: Number(row['blue_score'] ?? 0),
        scheduledAt: (row['scheduled_at'] as string | null) ?? null,
        matchNumberLabel: (row['match_number_label'] as string | null) ?? null,
        opponentName: null,
      };
    });
  }

  private async fetchCareerExchanges(matchIds: string[]): Promise<CareerExchangeInput[]> {
    // Every one: PostgREST answers 1000 rows at most, and a career holds more.
    const rows = await readEveryRowOfListOrFault<Row>('the read of exchanges', matchIds, (piece) =>
      this.supabase.service
        .from('exchanges')
        .select('id, match_id, type, voided')
        .in('match_id', piece),
    );

    return rows.map((row) => ({
      id: String(row['id']),
      matchId: String(row['match_id']),
      type: String(row['type']),
      voided: Boolean(row['voided']),
    }));
  }

  private async fetchCareerLeagueRankings(fighterId: string): Promise<CareerLeagueRankingInput[]> {
    const { data, error } = await this.supabase.service
      .from('league_rankings')
      .select(
        'rank, total_points, medal_count, ranking_group_key, leagues(name, slug, public_visibility, status)',
      )
      .eq('global_person_id', fighterId);
    if (error) return [];

    // Only published+public leagues — these are the ones with a live classement
    // the profile tile can deep-link into (matches /api/v1/me/leagues).
    return ((data ?? []) as Row[]).flatMap((row) => {
      const league = row['leagues'] as Row | null;
      if (!league || league['public_visibility'] !== true || league['status'] !== 'published') {
        return [];
      }
      return [
        {
          leagueName: String(league['name'] ?? ''),
          leagueSlug: String(league['slug'] ?? ''),
          rank: Number(row['rank'] ?? 0),
          totalPoints: Number(row['total_points'] ?? 0),
          medalCount: Number(row['medal_count'] ?? 0),
          group: String(row['ranking_group_key'] ?? ''),
        },
      ];
    });
  }

  private async getRefereeStatsForPerson(personId: string, includePrivateDetails: boolean) {
    const assignments = await this.fetchRefereeAssignmentsByPerson(personId);
    const matchIds = [...new Set(assignments.map((assignment) => assignment.matchId))];
    if (matchIds.length === 0) {
      return buildRefereeStats({ userId: personId, assignments: [], durations: [], penalties: [] });
    }

    const allAssignments = await this.fetchAssignmentsForMatches(matchIds);
    const durations = await this.fetchRefereeMatchDurations(matchIds);
    const penalties = await this.fetchRefereePenalties(matchIds);
    const buddyIds = [...new Set(allAssignments.map((assignment) => assignment.userId))].filter(
      (id) => id !== personId,
    );
    const buddiesByUserId = await this.fetchRefereeBuddyNames(buddyIds);
    const skillsByRole = includePrivateDetails
      ? await this.fetchRefereeSkillsByRole(allAssignments)
      : undefined;
    const matchFightersByMatchId = includePrivateDetails
      ? await this.fetchMatchFightersByMatch(matchIds)
      : undefined;
    // Protests faced are private (ruling 850): the public slug path never reads them.
    const protests = includePrivateDetails ? await this.fetchRefereeProtests(matchIds) : undefined;

    return buildRefereeStats({
      userId: personId,
      assignments: allAssignments,
      durations,
      penalties,
      protests,
      buddiesByUserId,
      includePrivateDetails,
      skillsByRole,
      matchFightersByMatchId,
    });
  }

  /**
   * Batched match_id → per-side name, score and the winning side, and the bout's round
   * wins and duel flag (its page prints `boardOf`). A failed read is a fault (`readRefereeBouts`).
   * A team side is named by its team; a Fighter resolves registrations → persons → global_persons
   * (same "Given Family" with global display-name fallback pattern as public-schedule's
   * resolveRegistrationNames). Used only on the private `/me` referee path.
   *
   * The winner is the stored one of either kind (`refereeBoutSides`), never by comparing
   * scores — a forfeit or a walkover can be won on a lower score, and a draw
   * has equal scores with no winner at all.
   */
  private async fetchMatchFightersByMatch(matchIds: string[]): Promise<Map<string, MatchFighters>> {
    const result = new Map<string, MatchFighters>();
    if (matchIds.length === 0) return result;

    const matches = await readRefereeBouts(this.supabase.service, matchIds);

    const regIds = [
      ...new Set(
        matches
          .flatMap((row) => [row['red_registration_id'], row['blue_registration_id']])
          .filter((id): id is string => typeof id === 'string' && id.length > 0),
      ),
    ];
    const namesByReg = await this.fetchNamesByRegistration(regIds);

    for (const row of matches) {
      // A duel bout's duels won and its flag, from its own copy (slice 6, call 37).
      const { redRoundWins, blueRoundWins, duels } = listBoardOf(row);
      result.set(String(row['id']), {
        redRoundWins,
        blueRoundWins,
        duels,
        ...refereeBoutSides(row, namesByReg),
        redScore: Number(row['red_score'] ?? 0),
        blueScore: Number(row['blue_score'] ?? 0),
      });
    }
    return result;
  }

  /**
   * Batched registration_id → fighter display name, resolving
   * registrations → persons → global_persons. Prefers the local "Given Family"
   * and falls back to the global display name — the same pattern as
   * public-schedule's resolveRegistrationNames. Registrations whose name can't
   * be resolved are simply absent from the map.
   */
  private async fetchNamesByRegistration(regIds: string[]): Promise<Map<string, string>> {
    const namesByReg = new Map<string, string>();
    if (regIds.length === 0) return namesByReg;

    // A referee's history spans every Event she worked: the ids in pieces, a refusal a fault.
    const regRows = await readEveryRowOfListOrFault<Row>(
      'the read of registrations',
      regIds,
      (ids) =>
        this.supabase.service
          .from('registrations')
          .select('id, persons ( given_name, family_name, global_persons ( display_name ) )')
          .in('id', ids),
    );
    for (const row of regRows) {
      const personRaw = row['persons'];
      const person = (Array.isArray(personRaw) ? personRaw[0] : personRaw) as Row | null;
      if (!person) continue;
      const given = String(person['given_name'] ?? '').trim();
      const family = String(person['family_name'] ?? '').trim();
      const gpRaw = person['global_persons'];
      const gp = (Array.isArray(gpRaw) ? gpRaw[0] : gpRaw) as { display_name?: string } | null;
      const name = `${given} ${family}`.trim() || (gp?.display_name ?? '').trim();
      if (name) namesByReg.set(String(row['id']), name);
    }
    return namesByReg;
  }

  private async fetchRefereeSkillsByRole(
    assignments: RefereeAssignmentInput[],
  ): Promise<Map<string, RefereeSkillInfo>> {
    const roleValues = [...new Set(assignments.map((a) => a.role).filter(Boolean))] as string[];
    if (roleValues.length === 0) return new Map();

    const { data, error } = await this.supabase.service
      .from('referee_skills')
      .select('id, name, color')
      .in('id', roleValues);
    if (error) throw databaseFailed('the read of referee_skills', error);

    const map = new Map<string, RefereeSkillInfo>();
    for (const row of (data ?? []) as Row[]) {
      const id = String(row['id']);
      map.set(id, {
        skillId: id,
        skillName: String(row['name'] ?? ''),
        skillColor: String(row['color'] ?? ''),
      });
    }
    return map;
  }

  private async fetchRefereeAssignmentsByPerson(
    personId: string,
  ): Promise<RefereeAssignmentInput[]> {
    // Page after page by id: PostgREST cuts a read at 1000 rows and says nothing, and every read
    // after this one reads only the bouts it returned. A refused page is a fault.
    const { rows } = await pagedReadOrFault('the read of referee_assignments', () =>
      readEveryRowById<Row>((after) => {
        const page = this.supabase.service
          .from('referee_assignments')
          .select(
            'id, match_id, person_id, role, matches(id, status, scheduled_at, match_number_label, pool_id, bracket_slot_id, pools(sort_order), bracket_slots(round), phases(type, round, config_json, tournaments(id, name, weapon, scoring_config_json, status, events(id, name, event_kind, status))))',
          )
          .eq('person_id', personId)
          .eq('scope_type', 'match')
          .not('match_id', 'is', null)
          .order('id');
        return (after === undefined ? page : page.gt('id', after)).limit(READ_PAGE);
      }),
    );
    return this.mapRefereeAssignments(rows);
  }

  private async fetchAssignmentsForMatches(matchIds: string[]): Promise<RefereeAssignmentInput[]> {
    const rows = await readEveryRowOfListOrFault<Row>(
      'the read of referee_assignments',
      matchIds,
      (ids) =>
        this.supabase.service
          .from('referee_assignments')
          .select(
            'id, match_id, person_id, role, matches(id, status, scheduled_at, match_number_label, pool_id, bracket_slot_id, pools(sort_order), bracket_slots(round), phases(type, round, config_json, tournaments(id, name, weapon, scoring_config_json, status, events(id, name, event_kind, status))))',
          )
          .in('match_id', ids)
          .eq('scope_type', 'match'),
    );
    return this.mapRefereeAssignments(rows);
  }

  /**
   * Maps a referee_assignments row to a stats-engine input. The engine's
   * `userId` field is now populated with person_id (= global_persons.id)
   * for dedup/aggregation purposes — referee identity is no longer keyed
   * on Supabase auth. In the order their bouts were planned (`dutiesInPlannedOrder`): the
   * history keeps it.
   */
  private mapRefereeAssignments(rows: unknown[]): RefereeAssignmentInput[] {
    return dutiesInPlannedOrder(rows as Row[])
      .map((row) => {
        const match = row['matches'] as Row | null;
        if (match && String(match['status']) !== 'completed') return null;
        const phase = match?.['phases'] as Row | null;
        const tournament = phase?.['tournaments'] as Row | null;
        const event = tournament?.['events'] as Row | null;
        // Only a public Tournament of a public Event, for everyone, her own stats included (ruling
        // 163); a row read without either status counts as hidden.
        if (!isPublicTournamentEmbed(tournament)) return null;
        // Only STANDARD work counts toward a referee's cross-event career stats
        // — mirrors the fighter career exclusion (fetchCareerRegistrations), so
        // test AND club events are both dropped. Scoped to the profile/career
        // path; per-event stats (event-stats.service) intentionally still
        // include every kind, per the 0129 precedent.
        if (!countsTowardStats(asEventKind(event?.['event_kind']))) return null;
        const pool = match?.['pools'] as Row | null;
        const bracketSlot = match?.['bracket_slots'] as Row | null;
        // bracketSize lives on the phase config (same source matches.service
        // uses to format round codes); pool sort_order is 0-indexed.
        const cfg = (phase?.['config_json'] as Record<string, unknown> | null) ?? null;
        const bracketSizeRaw = cfg ? (cfg['bracketSize'] ?? cfg['mainBracketSize']) : null;
        const poolSort = pool?.['sort_order'];
        const bracketRound = bracketSlot?.['round'];
        const poolRound = poolRoundOfPhase(phase);
        const assignment: RefereeAssignmentInput = {
          matchId: String(row['match_id']),
          userId: String(row['person_id']),
          role: (row['role'] as string | null) ?? null,
          eventId: (event?.['id'] as string | null) ?? null,
          eventName: (event?.['name'] as string | null) ?? null,
          tournamentId: (tournament?.['id'] as string | null) ?? null,
          tournamentName: (tournament?.['name'] as string | null) ?? null,
          // Carried per assignment: a referee's history spans tournaments, each
          // with its own configured side colours. Without this the profile had
          // nothing to resolve and fell back to red/blue.
          sideColors: sideColorsFromScoringConfig(tournament?.['scoring_config_json']),
          weapon: (tournament?.['weapon'] as string | null) ?? null,
          scheduledAt: (match?.['scheduled_at'] as string | null) ?? null,
          phaseType: (phase?.['type'] as string | null) ?? null,
          poolNumber: typeof poolSort === 'number' ? poolSort + 1 : null,
          poolRound,
          bracketRound: typeof bracketRound === 'number' ? bracketRound : null,
          bracketSize: typeof bracketSizeRaw === 'number' ? bracketSizeRaw : null,
        };
        return assignment;
      })
      .filter((assignment): assignment is RefereeAssignmentInput => Boolean(assignment));
  }

  private async fetchRefereeMatchDurations(
    matchIds: string[],
  ): Promise<RefereeMatchDurationInput[]> {
    const rows = await readEveryRowOfListOrFault<Row>('the read of matches', matchIds, (ids) =>
      this.supabase.service
        .from('matches')
        .select('id, duration_active_ms, match_events(type, occurred_at, adjustment_ms, sequence)')
        .in('id', ids),
    );
    return rows.map((row) => ({
      matchId: String(row['id']),
      durationActiveMs:
        row['duration_active_ms'] === null || row['duration_active_ms'] === undefined
          ? null
          : Number(row['duration_active_ms']),
      events: ((row['match_events'] as Row[] | null) ?? []).map((event) => ({
        type: String(event['type']),
        occurredAt: String(event['occurred_at']),
        adjustmentMs:
          event['adjustment_ms'] === null || event['adjustment_ms'] === undefined
            ? null
            : Number(event['adjustment_ms']),
        sequence: Number(event['sequence'] ?? 0),
      })),
    }));
  }

  private async fetchRefereePenalties(matchIds: string[]): Promise<RefereePenaltyInput[]> {
    const rows = await readEveryRowOfListOrFault<Row>(
      'the read of match_penalties',
      matchIds,
      (ids) =>
        this.supabase.service
          .from('match_penalties')
          .select('id, match_id, card, voided')
          .in('match_id', ids),
    );
    return rows.map((row) => ({
      matchId: String(row['match_id']),
      card: String(row['card']),
      voided: Boolean(row['voided']),
    }));
  }

  /** Protests made on the referee's Matches (private `/me` path only, ruling 850). Voided ones are
   *  read and left out by `protestsFacedBy`, as the card read does. Best-effort: a failed read
   *  counts none so the page still loads, and logs a warning. */
  private async fetchRefereeProtests(matchIds: string[]): Promise<RefereeProtestInput[]> {
    let rows: Row[];
    try {
      rows = await readEveryRowOfList<Row>(matchIds, (ids) =>
        this.supabase.service
          .from('match_protests')
          .select('id, match_id, voided')
          .in('match_id', ids),
      );
    } catch (err) {
      if (!(err instanceof PageReadFailed)) throw err;
      this.logger.warn(`referee stats: protests not read: ${err.message}`);
      return [];
    }
    return rows.map((row) => ({
      matchId: String(row['match_id']),
      voided: Boolean(row['voided']),
    }));
  }

  /** Protests a fighter MADE, keyed to their career registrations (private `/me` dashboard
   *  only, ruling 846). Voided ones are left out by the query. Best-effort: a failed read answers
   *  none so the dashboard still loads, and logs a warning. */
  private async fetchFighterProtests(registrationIds: string[]): Promise<CareerProtestInput[]> {
    const { data, error } = await this.supabase.service
      .from('match_protests')
      .select('registration_id, voided')
      .in('registration_id', registrationIds)
      .eq('voided', false);
    if (error) {
      this.logger.warn(`fighter career: protests not read: ${error.message}`);
      return [];
    }
    return ((data ?? []) as Row[]).map((row) => ({
      registrationId: String(row['registration_id']),
    }));
  }

  /** Cards a fighter RECEIVED, keyed to their career registrations (private
   *  `/me` dashboard only). `category` coalesces the ruleset entry's snapshotted
   *  `short_name` with a manual card's free-text `reason`. Voided cards are
   *  excluded at the query level. Best-effort: any error yields no penalties
   *  rather than breaking dashboard load. */
  private async fetchFighterPenalties(registrationIds: string[]): Promise<CareerPenaltyInput[]> {
    const { data, error } = await this.supabase.service
      .from('match_penalties')
      .select('registration_id, card, short_name, reason, voided')
      .in('registration_id', registrationIds)
      .eq('voided', false);
    if (error) return [];
    return ((data ?? []) as Row[]).map((row) => {
      const shortName = (row['short_name'] as string | null) ?? null;
      const reason = (row['reason'] as string | null) ?? null;
      return {
        registrationId: String(row['registration_id']),
        card: String(row['card']),
        category: shortName ?? reason,
      };
    });
  }

  private async fetchRefereeBuddyNames(
    personIds: string[],
  ): Promise<Record<string, { userId: string; displayName: string | null }>> {
    if (personIds.length === 0) return {};
    // Post-0063: referee identity is global_persons.id. Resolve display
    // names directly from the global table — works for both claimed and
    // unclaimed referees uniformly. A career's co-referees are read in pieces of ids, page after
    // page; a refused read is a fault, never a list of nameless co-referees.
    const rows = await readEveryRowOfListOrFault<Row>(
      'the read of global_persons',
      personIds,
      (ids) =>
        this.supabase.service
          .from('global_persons')
          .select('id, given_name, family_name')
          .in('id', ids),
    );
    const result: Record<string, { userId: string; displayName: string | null }> = {};
    for (const personId of personIds) result[personId] = { userId: personId, displayName: null };
    for (const row of rows) {
      const id = String(row['id']);
      result[id] = {
        userId: id,
        displayName:
          `${String(row['given_name'] ?? '')} ${String(row['family_name'] ?? '')}`.trim(),
      };
    }
    return result;
  }

  // ── Global-persons new methods ────────────────────────────────────────────────

  async listGlobalPersons(query: GlobalPersonQueryDto, opts: { includeContactPii?: boolean } = {}) {
    // An ALLOW-list, not `select('*')`. The previous query returned the whole
    // row, so every column ever added to global_persons shipped to the caller on
    // the day it landed — email (0075), date_of_birth, claimed_by_user_id and
    // public_visibility (0126) all did. An allow-list fails CLOSED: a new column
    // is invisible here until someone adds it deliberately.
    const columns = opts.includeContactPii
      ? `${GLOBAL_PERSON_PICKER_COLUMNS}, ${GLOBAL_PERSON_STAFF_COLUMNS}`
      : GLOBAL_PERSON_PICKER_COLUMNS;

    // Live profiles only (ruling 1272): the roster's and the Workshops' pickers link what it lists.
    let q = applyReachable(
      this.supabase.service
        .from('global_persons')
        .select(`${columns}, clubs(id, name, slug, abbreviation, city, country_code)`),
    )
      .order('family_name', { ascending: true })
      .order('given_name', { ascending: true });

    if (query.q) {
      // Strip PostgREST meta-characters before interpolating into `.or(...)`.
      // Without this, a `,` / `(` / `)` in `q` can inject sibling filter
      // clauses that broaden the WHERE beyond the intended search.
      const safe = sanitizePostgrestFilterValue(query.q);
      if (safe) {
        q = q.or(
          `given_name.ilike.%${safe}%,family_name.ilike.%${safe}%,display_name.ilike.%${safe}%`,
        ) as typeof q;
      }
    }
    if (query.roles) {
      for (const role of query.roles) {
        q = q.eq(`is_${role}`, true) as typeof q;
      }
    }

    const { data, error } = await q;
    if (error) throw databaseFailed('the read of global_persons', error);
    return data ?? [];
  }

  async createGlobalPerson(dto: CreateGlobalPersonDto) {
    const displayName = this.resolveDisplayName(dto.givenName, dto.familyName, dto.displayName);
    this.assertAtLeastOneRole({
      isFighter: dto.isFighter,
      isReferee: dto.isReferee,
      isWorkshopParticipant: dto.isWorkshopParticipant,
      isInstructor: dto.isInstructor,
    });
    const clubId = await this.resolveGlobalPersonClubInput(dto);
    const baseSlug = slugify(displayName);
    const slug = `${baseSlug}-${Date.now().toString(36)}`;

    const { data, error } = await this.supabase.service
      .from('global_persons')
      .insert({
        slug,
        display_name: displayName,
        given_name: dto.givenName.trim(),
        family_name: dto.familyName.trim(),
        club_id: clubId,
        hema_ratings_id: storedHemaRatingsId(dto.hemaRatingsId),
        email: dto.email?.trim().toLowerCase() || null,
        date_of_birth: dto.dateOfBirth?.trim() || null,
        is_fighter: dto.isFighter ?? false,
        is_referee: dto.isReferee ?? false,
        is_workshop_participant: dto.isWorkshopParticipant ?? false,
        is_instructor: dto.isInstructor ?? false,
        // A super admin's: public whatever its entries (ruling 176a).
        made_outside_roster: true,
      })
      .select('*, clubs(id, name, slug, abbreviation, city, country_code)')
      .single();

    if (error) {
      // Partial unique index on LOWER(email) from migration 0075 —
      // surface as a 409 so the UI can render a friendly message. The table's
      // other unique keys (its slug) say nothing about the address.
      if (isUniqueViolation(error, GLOBAL_PERSON_EMAIL_KEY)) {
        throw new ConflictException('email_in_use');
      }
      throw hemaRatingsIdTaken(error) ?? databaseFailed('the write of global_persons', error);
    }

    if (dto.isReferee) {
      await this.ensureRefereeProfile(String((data as Row)['id']));
    }

    return data;
  }

  async updateGlobalPerson(id: string, dto: UpdateGlobalPersonDto) {
    const { data: existing, error: existingError } = await applyReachable(
      this.supabase.service.from('global_persons').select('*').eq('id', id),
    ).maybeSingle();

    if (existingError) throw databaseFailed('the read of global_persons', existingError);
    if (!existing) throw editedProfileGone();

    const row = existing as Row;
    const nextRoles = {
      isFighter: dto.isFighter ?? Boolean(row['is_fighter']),
      isReferee: dto.isReferee ?? Boolean(row['is_referee']),
      isWorkshopParticipant: dto.isWorkshopParticipant ?? Boolean(row['is_workshop_participant']),
      isInstructor: dto.isInstructor ?? Boolean(row['is_instructor']),
    };
    this.assertAtLeastOneRole(nextRoles);

    const updates: Record<string, unknown> = {};
    if (dto.givenName !== undefined) updates['given_name'] = dto.givenName.trim();
    if (dto.familyName !== undefined) updates['family_name'] = dto.familyName.trim();
    if (dto.displayName !== undefined) {
      const givenName = String(updates['given_name'] ?? row['given_name'] ?? '');
      const familyName = String(updates['family_name'] ?? row['family_name'] ?? '');
      updates['display_name'] = this.resolveDisplayName(givenName, familyName, dto.displayName);
    }
    if (this.hasClubInput(dto)) {
      updates['club_id'] = await this.resolveGlobalPersonClubInput(dto);
    }
    if (dto.hemaRatingsId !== undefined) {
      updates['hema_ratings_id'] = storedHemaRatingsId(dto.hemaRatingsId);
    }
    if (dto.email !== undefined) {
      updates['email'] = dto.email?.trim().toLowerCase() || null;
    }
    if (dto.dateOfBirth !== undefined) {
      updates['date_of_birth'] = dto.dateOfBirth?.trim() || null;
    }
    if (dto.isFighter !== undefined) updates['is_fighter'] = dto.isFighter;
    if (dto.isReferee !== undefined) updates['is_referee'] = dto.isReferee;
    if (dto.isWorkshopParticipant !== undefined) {
      updates['is_workshop_participant'] = dto.isWorkshopParticipant;
    }
    if (dto.isInstructor !== undefined) updates['is_instructor'] = dto.isInstructor;
    updates['updated_at'] = new Date().toISOString();

    // Live still: an erasure since the read would get a name and an address written back.
    const { data, error } = await applyReachable(
      this.supabase.service
        .from('global_persons')
        .update(updates)
        .eq('id', id)
        .select('*, clubs(id, name, slug, abbreviation, city, country_code)'),
    ).maybeSingle();

    if (error) {
      if (isUniqueViolation(error, GLOBAL_PERSON_EMAIL_KEY)) {
        throw new ConflictException('email_in_use');
      }
      throw hemaRatingsIdTaken(error) ?? databaseFailed('the write of global_persons', error);
    }
    if (!data) throw editedProfileGone();

    if (nextRoles.isReferee) await this.ensureRefereeProfile(id);
    return data;
  }

  /**
   * The catalog the preview checks weapons against. An add-on to the preview: if it cannot be read,
   * the preview still loads with no weapon marked, and the commit skips unknown names as usual.
   */
  private async previewWeaponCatalog(): Promise<CatalogWeaponRow[] | null> {
    try {
      return await readWeaponCatalog(this.supabase.service as never);
    } catch (err) {
      this.logger.warn(
        `import preview: weapons not checked: ${err instanceof Error ? err.message : String(err)}`,
      );
      return null;
    }
  }

  async previewGlobalPersonsImport(buffer: Buffer): Promise<{
    summary: { total: number; ok: number; invalid: number; duplicate: number };
    /** The file's headers, as written, that name no column this import reads. */
    unknownColumns: string[];
    rows: Array<{
      index: number;
      status: 'ok' | 'invalid' | 'duplicate';
      /** Why an invalid row is refused; null on the others. */
      problem: ImportRowProblem | null;
      duplicate: { id: string; displayName: string } | null;
      /** The row's weapons that are not on the list; the commit skips them (ruling 703). */
      unknownWeapons: string[];
      raw: string;
      fields: {
        givenName: string;
        familyName: string;
        displayName: string;
        hemaRatingsId: string | null;
        email: string | null;
        dateOfBirth: string | null;
        clubLabel: string | null;
        clubAbbreviation: string | null;
        clubCity: string | null;
        genderCategory: NonNullable<CsvRow['gender_category']> | null;
        weapons: string | null;
        isFighter: boolean;
        isReferee: boolean;
        isWorkshopParticipant: boolean;
        isInstructor: boolean;
      };
    }>;
  }> {
    const parsed = this.csvImport.parse(buffer, GLOBAL_IMPORT_COLUMNS);
    const validRows = parsed.rows;
    const invalidRows = parsed.invalid;
    const catalog = await this.previewWeaponCatalog();

    // Collect lookup keys for duplicate detection
    const nameKeys = new Set<string>();
    const hemaIds = new Set<string>();
    for (const row of validRows) {
      nameKeys.add(
        `${row.given_name.toLowerCase().trim()} ${row.family_name.toLowerCase().trim()}`,
      );
      if (row.hema_ratings_id) hemaIds.add(row.hema_ratings_id);
    }

    const nameMatches = new Map<string, { id: string; displayName: string }>();
    const hemaMatches = new Map<
      string,
      { name: NameParts; profile: { id: string; displayName: string } }
    >();

    if (nameKeys.size > 0 || hemaIds.size > 0) {
      // Every live profile, page after page by id: PostgREST cuts one read at 1000 rows, and a
      // profile past the cut was offered as "create", a second one (closing review C-M1). Not by the
      // file's names: the match below is on trimmed lower case, which no `.in()` reproduces.
      const existing = await readEveryLiveProfileName(this.supabase.service);
      for (const row of existing) {
        const id = String(row['id']);
        const given = String(row['given_name'] ?? '')
          .toLowerCase()
          .trim();
        const family = String(row['family_name'] ?? '')
          .toLowerCase()
          .trim();
        const displayName = String(row['display_name'] ?? '');
        const key = `${given} ${family}`;
        if (!nameMatches.has(key)) nameMatches.set(key, { id, displayName });
        const hema = typeof row['hema_ratings_id'] === 'string' ? row['hema_ratings_id'] : null;
        const name = { givenName: given, familyName: family };
        if (hema) hemaMatches.set(hema, { name, profile: { id, displayName } });
      }
    }

    const out: Awaited<ReturnType<FightersService['previewGlobalPersonsImport']>>['rows'] = [];

    for (const inv of invalidRows) {
      out.push({
        index: inv.line,
        status: 'invalid',
        problem: { reason: inv.reason, value: inv.value },
        duplicate: null,
        unknownWeapons: [], // an invalid row is not imported at all
        raw: inv.raw ?? '',
        fields: {
          givenName: '',
          familyName: '',
          displayName: '',
          hemaRatingsId: null,
          email: null,
          dateOfBirth: null,
          clubLabel: null,
          clubAbbreviation: null,
          clubCity: null,
          genderCategory: null,
          weapons: null,
          isFighter: false,
          isReferee: false,
          isWorkshopParticipant: false,
          isInstructor: false,
        },
      });
    }

    for (const row of validRows) {
      const key = `${row.given_name.toLowerCase().trim()} ${row.family_name.toLowerCase().trim()}`;
      const dupByName = nameMatches.get(key);
      // The number's profile under another name is another person's (ruling 1270): overwriting it
      // would give it this row's name. The commit answers for the number.
      const numbered = row.hema_ratings_id ? hemaMatches.get(row.hema_ratings_id) : undefined;
      const rowName = { givenName: row.given_name, familyName: row.family_name };
      const dupByHema = numbered && sameName(numbered.name, rowName) ? numbered.profile : undefined;
      const duplicate = dupByName ?? dupByHema ?? null;
      out.push({
        index: row.line,
        status: duplicate ? 'duplicate' : 'ok',
        problem: null,
        duplicate,
        unknownWeapons: catalog ? unknownWeaponNames(catalog, row.weapons) : [],
        raw: '',
        fields: {
          givenName: row.given_name,
          familyName: row.family_name,
          displayName: row.display_name?.trim() || `${row.given_name} ${row.family_name}`,
          hemaRatingsId: row.hema_ratings_id ?? null,
          email: row.email ?? null,
          dateOfBirth: row.date_of_birth ?? null,
          clubLabel: row.club ?? null,
          clubAbbreviation: row.club_abv ?? null,
          clubCity: row.club_city ?? null,
          genderCategory: row.gender_category ?? null,
          weapons: row.weapons ?? null,
          isFighter: parseBoolCell(row.is_fighter),
          isReferee: parseBoolCell(row.is_referee),
          isWorkshopParticipant: parseBoolCell(row.is_workshop_participant),
          // CSV import has no is_instructor column yet — instructors are set via
          // event tagging (auto-tick) or the admin role checkbox.
          isInstructor: false,
        },
      });
    }

    out.sort((a, b) => a.index - b.index);

    const summary = out.reduce(
      (acc, row) => {
        acc.total++;
        acc[row.status]++;
        return acc;
      },
      { total: 0, ok: 0, invalid: 0, duplicate: 0 },
    );

    return { summary, unknownColumns: parsed.unknownColumns, rows: out };
  }

  async commitGlobalPersonsImport(decisions: ImportDecisionDto[]): Promise<{
    created: number;
    updated: number;
    skipped: number;
    failed: Array<{ index: number } & ImportRowProblem>;
    newClubs: string[];
  }> {
    let created = 0;
    let updated = 0;
    let skipped = 0;
    const failed: Array<{ index: number } & ImportRowProblem> = [];
    // The admin reads "not saved" on the row; the log keeps the database's code. Its words can
    // quote the value it refused, a birth date among them (the ops agent reads logs).
    const notSaved = (index: number, cause: unknown) => {
      this.logger.warn(`global import: row on line ${index} not saved: ${logReason(cause)}`);
      failed.push({ index, reason: 'not_saved' });
    };
    const refused = (
      { index, hemaRatingsId }: ImportDecisionDto,
      error: { code?: string; message?: string },
    ) => {
      if (!isUniqueViolation(error, GLOBAL_PERSON_HEMA_KEY)) {
        return notSaved(index, unreadable('row not saved', error));
      }
      failed.push({ index, reason: HEMA_RATINGS_ID_TAKEN_CODE, value: hemaRatingsId?.trim() });
    };
    const newClubs: string[] = [];

    for (const decision of decisions) {
      if (decision.action === 'skip') {
        skipped++;
        continue;
      }

      const givenName = decision.givenName?.trim();
      const familyName = decision.familyName?.trim();
      if (!givenName || !familyName) {
        const reason = givenName ? 'missing_family_name' : 'missing_given_name';
        failed.push({ index: decision.index, reason });
        continue;
      }

      let clubId: string | null = null;
      if (decision.clubLabel || decision.clubAbbreviation) {
        clubId = await this.resolveOrCreateClubForImport(
          {
            name: decision.clubLabel,
            abv: decision.clubAbbreviation,
            city: decision.clubCity,
          },
          newClubs,
        );
      }

      const displayName = decision.displayName?.trim() || `${givenName} ${familyName}`;
      const emailRaw = decision.email?.trim().toLowerCase() || null;
      const dobRaw = decision.dateOfBirth?.trim() || null;
      if (dobRaw && !/^\d{4}-\d{2}-\d{2}$/.test(dobRaw)) {
        failed.push({ index: decision.index, reason: 'invalid_date_of_birth', value: dobRaw });
        continue;
      }
      // The super-admin has reviewed every row in the table; trust the
      // explicit per-row decision here. The no-overwrite-if-set rule
      // only applies to the auto-resolve path used by per-event
      // participant adds (persons.service.resolveOrCreateGlobalPerson).
      const payload = {
        display_name: displayName,
        given_name: givenName,
        family_name: familyName,
        club_id: clubId,
        hema_ratings_id: storedHemaRatingsId(decision.hemaRatingsId),
        email: emailRaw,
        date_of_birth: dobRaw,
        // Only when the file says one: an overwrite from a file with no gender keeps the one the
        // Fighter set on her profile (closing review 7b, part 1 m2).
        ...(decision.genderCategory === undefined
          ? {}
          : { gender_category: decision.genderCategory }),
        is_fighter: decision.isFighter ? 'true' : 'false',
        is_referee: decision.isReferee ? 'true' : 'false',
        is_workshop_participant: decision.isWorkshopParticipant ? 'true' : 'false',
        is_instructor: decision.isInstructor ? 'true' : 'false',
      };

      try {
        let globalPersonId: string | null = null;
        if (decision.action === 'overwrite') {
          if (!decision.targetGlobalPersonId) {
            failed.push({ index: decision.index, reason: 'no_profile_to_overwrite' });
            continue;
          }
          // Live still: an overwrite would write a name and an address back on an erased one (1272).
          const { data: overwritten, error } = await applyReachable(
            this.supabase.service
              .from('global_persons')
              .update({ ...payload, updated_at: new Date().toISOString() })
              .eq('id', decision.targetGlobalPersonId),
          ).select('id');
          if (error) {
            refused(decision, error);
            continue;
          }
          if (overwritten?.length === 0) {
            failed.push({ index: decision.index, reason: 'no_profile_to_overwrite' });
            continue;
          }
          globalPersonId = decision.targetGlobalPersonId;
          updated++;
        } else {
          const baseSlug = slugify(displayName);
          const slug = `${baseSlug}-${Date.now().toString(36)}`;
          const { data, error } = await this.supabase.service
            .from('global_persons')
            .insert({ slug, ...payload, made_outside_roster: true }) // A super admin's (176a).
            .select('id')
            .single();
          if (error) {
            refused(decision, error);
            continue;
          }
          globalPersonId = data ? String((data as Row)['id']) : null;
          created++;
        }
        // Weapons live on global_persons via fighter_weapons; a blank cell is a
        // no-op, so it never clears a profile's existing weapons.
        if (globalPersonId && decision.weapons) {
          await replaceFighterWeaponsFromCell(
            this.supabase.service as never,
            globalPersonId,
            decision.weapons,
          );
        }
      } catch (err) {
        notSaved(decision.index, err);
      }
    }

    return { created, updated, skipped, failed, newClubs: [...new Set(newClubs)] };
  }

  private async resolveOrCreateClubForImport(
    club: { name?: string; abv?: string; city?: string },
    newClubs: string[],
  ): Promise<string | null> {
    // Try exact abbreviation match first
    if (club.abv) {
      const { data: byAbv } = await this.supabase.service
        .from('clubs')
        .select('id')
        .ilike('abbreviation', club.abv.trim())
        .maybeSingle();
      if (byAbv) return String((byAbv as Row)['id']);
    }

    // Try exact name match
    if (club.name) {
      const { data: byName } = await this.supabase.service
        .from('clubs')
        .select('id')
        .ilike('name', club.name.trim())
        .maybeSingle();
      if (byName) return String((byName as Row)['id']);
    }

    // Create unverified club
    const name = club.name || club.abv || '';
    if (!name) return null;

    const slug = `${slugify(name)}-${Date.now().toString(36)}`;
    const { data, error } = await this.supabase.service
      .from('clubs')
      .insert({
        name,
        slug,
        abbreviation: club.abv?.trim().toUpperCase() ?? null,
        city: club.city ?? null,
        unverified: 'true',
      })
      .select('id')
      .single();

    if (error) return null;
    newClubs.push(name);
    return String((data as Row)['id']);
  }

  private resolveDisplayName(
    givenName: string,
    familyName: string,
    displayName?: string | null,
  ): string {
    const explicit = displayName?.trim();
    if (explicit) return explicit;
    return `${givenName.trim()} ${familyName.trim()}`.trim();
  }

  private assertAtLeastOneRole(roles: {
    isFighter?: boolean;
    isReferee?: boolean;
    isWorkshopParticipant?: boolean;
    isInstructor?: boolean;
  }): void {
    if (
      !roles.isFighter &&
      !roles.isReferee &&
      !roles.isWorkshopParticipant &&
      !roles.isInstructor
    ) {
      throw new BadRequestException('At least one global profile role is required');
    }
  }

  private trimOptional(value: string | null | undefined): string | null {
    const trimmed = value?.trim();
    return trimmed ? trimmed : null;
  }

  private hasClubInput(input: {
    clubId?: string | null;
    clubName?: string;
    clubAbbreviation?: string;
    clubCity?: string;
  }): boolean {
    return (
      input.clubId !== undefined ||
      input.clubName !== undefined ||
      input.clubAbbreviation !== undefined ||
      input.clubCity !== undefined
    );
  }

  private async resolveGlobalPersonClubInput(input: {
    clubId?: string | null;
    clubName?: string;
    clubAbbreviation?: string;
    clubCity?: string;
  }): Promise<string | null> {
    if (input.clubId !== undefined) return input.clubId || null;
    if (!input.clubName && !input.clubAbbreviation) return null;
    return this.resolveOrCreateClubForImport(
      {
        name: this.trimOptional(input.clubName) ?? undefined,
        abv: this.trimOptional(input.clubAbbreviation) ?? undefined,
        city: this.trimOptional(input.clubCity) ?? undefined,
      },
      [],
    );
  }

  private async ensureRefereeProfile(globalPersonId: string): Promise<void> {
    await this.supabase.service
      .from('referee_profiles')
      .upsert(
        { global_person_id: globalPersonId },
        { onConflict: 'global_person_id', ignoreDuplicates: true },
      );
  }

  async linkWorkshopEnrollment(enrollmentId: string, globalPersonId: string) {
    if (!(await isLiveProfile(this.supabase.service, globalPersonId))) throw pickedProfileGone();

    // An instructor holds no participant seat in a workshop they teach
    // (enforced on self-enrollment in EnrollmentService.enroll). Linking an
    // orphan enrollment to that workshop's instructor would recreate exactly
    // that state through the back door, so reject it here too.
    if (await this.enrollmentIsTaughtBy(enrollmentId, globalPersonId)) {
      throw new ForbiddenException(
        'This person teaches the workshop — they cannot be linked to an enrollment in it.',
      );
    }

    const { error } = await this.supabase.service
      .from('workshop_enrollments')
      .update({ global_person_id: globalPersonId })
      .eq('id', enrollmentId)
      .is('global_person_id', null);

    if (error) throw databaseFailed('the write of workshop_enrollments', error);
  }

  /** True when `globalPersonId` is a listed instructor of the enrollment's workshop. */
  private async enrollmentIsTaughtBy(
    enrollmentId: string,
    globalPersonId: string,
  ): Promise<boolean> {
    const { data: enrollment, error: enrollmentError } = await this.supabase.service
      .from('workshop_enrollments')
      .select('workshop_sessions ( workshop_id )')
      .eq('id', enrollmentId)
      .maybeSingle();
    if (enrollmentError) throw databaseFailed('the read of workshop_enrollments', enrollmentError);

    // UNIQUE(workshop_id) on workshop_sessions (migration 0098) makes PostgREST
    // embed the parent as an object, but it can still arrive as an array.
    const raw = (enrollment as { workshop_sessions?: unknown } | null)?.workshop_sessions;
    const session = (Array.isArray(raw) ? raw[0] : raw) as { workshop_id?: string | null } | null;
    const workshopId = session?.workshop_id ?? null;
    if (!workshopId) return false;

    const { data, error } = await this.supabase.service
      .from('workshop_instructors')
      .select('id')
      .eq('workshop_id', workshopId)
      .eq('global_person_id', globalPersonId)
      .maybeSingle(); // UNIQUE(workshop_id, global_person_id) — migration 0103
    if (error) throw databaseFailed('the read of workshop_instructors', error);

    return Boolean(data);
  }
}

/**
 * Parse a CSV cell as a boolean. Accepts (case-insensitive):
 *   "1" / "0", "true" / "false", "yes" / "no". Empty / undefined → false.
 * Anything else also → false — we never want a half-imported row to inherit
 * accidental truthiness.
 */
export function parseBoolCell(value: string | undefined | null): boolean {
  if (value === undefined || value === null) return false;
  const trimmed = value.trim().toLowerCase();
  // A French file (its `combattant` / `arbitre` columns, O18) says "oui" / "vrai".
  return ['1', 'true', 'yes', 'oui', 'vrai'].includes(trimmed);
}
