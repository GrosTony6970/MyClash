import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import { databaseFailed, isFailedRead, reportDatabaseFault } from '../../common/database-failed';
import { isFlagEnabledDirect } from '../../common/feature-flag-direct';
import { OwnWordsError } from '../../common/log-reason';
import { applyReachable } from '../fighters/directory-predicate';
import { SupabaseService } from '../supabase/supabase.service';
import { cleanHtmlText, decodeHtml } from './hema-ratings-html';
import { ratingNamesOf, readWeaponNames, type WeaponNames } from './weapon-names';
import {
  fightersByName,
  ratingsByWeapon,
  pickWeaponRating,
  type WeaponRating,
  type WeaponRatings,
} from './weapon-rating';

/** The HEMA Ratings sync queue's one name and job: this service enqueues, the worker consumes. */
export const HEMA_RATINGS_QUEUE_NAME = 'hema-ratings-sync';
export const HEMA_RATINGS_SYNC_JOB = 'sync';

const HEMA_RATINGS_USER_AGENT =
  'MyClash/1.0 (HEMA event management platform; contact: admin@myclash.fr)';
const HEMA_RATINGS_INDEX_URL = 'https://hemaratings.com/fighters/';

/** Far above the largest page seen (1.9 MB): a longer answer is no fighter's page. */
const MAX_PAGE_MB = 10;

/** The text of an answer, given up at the first piece above the limit. */
async function readPage(response: Response): Promise<string> {
  const pieces: Uint8Array[] = [];
  let size = 0;
  for await (const piece of response.body ?? []) {
    size += piece.byteLength;
    if (size > MAX_PAGE_MB * 1024 * 1024) {
      throw new OwnWordsError(`hemaratings.com sent a page above ${MAX_PAGE_MB} MB`);
    }
    pieces.push(piece);
  }
  return new TextDecoder().decode(Buffer.concat(pieces));
}

/** HEMA Ratings has no page for the number: it answers 404 to one it does not know. */
export class HemaRatingsNoPageError extends OwnWordsError {}

/**
 * The one download of a fighter's page: the ratings and the bouts are both read from it. A roster
 * row's number can be any text, and only digits may go into the address. Its errors never hold the
 * address: the fighter's number is in it, and a log line may print them.
 */
export async function fetchHemaRatingsDetailHtml(id: string): Promise<string> {
  if (!/^\d+$/.test(id)) throw new OwnWordsError('a HEMA Ratings number holds digits only');
  const url = `https://hemaratings.com/fighters/details/${id}/`;
  const response = await fetch(url, {
    headers: { 'User-Agent': HEMA_RATINGS_USER_AGENT, Accept: 'text/html' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    const Refusal = response.status === 404 ? HemaRatingsNoPageError : OwnWordsError;
    throw new Refusal(`hemaratings.com returned HTTP ${response.status}`);
  }
  return readPage(response);
}

/**
 * Fetch + parse a single fighter's HEMA Ratings profile from the upstream
 * detail page. Exposed at module scope so both the daily-sync worker and
 * the admin "refresh this fighter" endpoint share the same fetch path.
 */
export async function fetchHemaRatingsProfile(id: string): Promise<HemaRatingsProfile> {
  return parseHemaRatingsDetailHtml(id, await fetchHemaRatingsDetailHtml(id));
}

export interface HemaRatingsSearchResult {
  id: string;
  name: string;
  club: string;
  /**
   * Fighter's country. Null when the snapshot entry hasn't been enriched
   * yet — the search endpoint pre-enriches results when missing, and the
   * /sync endpoint writes nationality into the snapshot on selection, so
   * repeat searches of the same fighter are warm.
   */
  nationality: string | null;
  detailsUrl: string;
}

export interface HemaRatingsRow {
  weapon: string;
  category: string;
  rank: number | null;
  weightedRating: number;
  lastCompeted: string | null;
}

export interface HemaRatingsProfile {
  id: string;
  name: string;
  club: string;
  nationality?: string | null;
  detailsUrl: string;
  ratings: HemaRatingsRow[];
}

export interface HemaRatingsProfileResponse extends HemaRatingsProfile {
  syncedAt: string;
  /** One rating per weapon, under the catalogue's name of the weapon (`ratingsByWeapon`). */
  byWeapon: Array<{ weapon: string; rating: HemaRatingsRow }>;
}

export interface RatingHistorySeries {
  weapon: string;
  category: string;
  points: Array<{ date: string; rating: number; rank: number | null }>;
}

// ── Admin surface types ─────────────────────────────────────────────────────

export interface TrackedFighterRow {
  /** global_persons.id */
  globalPersonId: string;
  /** global_persons.slug — used for cross-links to the fighter profile. */
  slug: string | null;
  /** Display name, prefers global_persons.display_name. */
  displayName: string;
  givenName: string | null;
  familyName: string | null;
  clubName: string | null;
  photoUrl: string | null;
  /** The HEMA Ratings numeric ID stored on global_persons.hema_ratings_id. */
  hemaRatingsId: string;
  /** Latest snapshot synced_at timestamp (null when no snapshot exists yet). */
  syncedAt: string | null;
  /** Profile ratings for this fighter from the latest snapshot. */
  ratings: HemaRatingsRow[];
  /** Most-recent lastCompeted across all weapons (display convenience). */
  lastCompeted: string | null;
  /** True when the latest snapshot has no profile for this fighter. */
  profileMissing: boolean;
}

export interface SyncHistoryEntry {
  id: string;
  syncedAt: string;
  fighterCount: number;
}

export interface HemaRatingsHealthResult {
  ok: boolean;
  status: number | null;
  latencyMs: number;
  error?: string;
}

interface SnapshotFighter {
  id: number | string | null;
  name: string;
  club?: string | null;
  nationality?: string | null;
  detailsUrl?: string | null;
  ratings?: HemaRatingsRow[] | null;
}

function normalize(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function normalizeToken(value: string): string {
  return normalize(value).replace(/[^a-z0-9]+/g, '');
}

function scoreFighter(fighter: SnapshotFighter, query: string): number {
  const q = normalize(query);
  const name = normalize(fighter.name);
  const club = normalize(fighter.club ?? '');
  const haystack = `${name} ${club}`.trim();

  if (!q) return 0;
  if (name === q) return 100;
  if (name.startsWith(q)) return 80;
  if (haystack.includes(q)) return 60;

  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return 0;
  return tokens.reduce((sum, token) => sum + (haystack.includes(token) ? 10 : 0), 0);
}

function htmlToLines(html: string): string[] {
  return decodeHtml(
    html
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(h[1-6]|p|div|li|tr|table|section)>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split(/\n+/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function monthToIso(month: string | undefined): string | null {
  if (!month) return null;
  const parsed = Date.parse(`${month} 1 UTC`);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function parseCurrentRank(value: string): number | null {
  const match = value.match(/\d+/);
  return match ? parseInt(match[0], 10) : null;
}

function parseCurrentWeightedRating(value: string): number | null {
  const match = value.match(/\d+(?:\.\d+)?/);
  return match ? parseFloat(match[0]) : null;
}

function extractProfileTableField(html: string, label: string): string | null {
  const rowPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowPattern.exec(html)) !== null) {
    const row = rowMatch[1] ?? '';
    const cells = Array.from(row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map((match) =>
      cleanHtmlText(match[1] ?? ''),
    );
    if (cells.length < 2) continue;
    if (cells[0]?.toLowerCase() === label.toLowerCase()) return cells[1] ?? null;
  }
  return null;
}

function parseCurrentRatingsTable(html: string): HemaRatingsRow[] {
  const ratingsHeading = html.search(/<h3[^>]*>\s*Ratings\s*<\/h3>/i);
  if (ratingsHeading < 0) return [];

  const tableStart = html.indexOf('<table', ratingsHeading);
  if (tableStart < 0) return [];
  const tableEnd = html.indexOf('</table>', tableStart);
  if (tableEnd < tableStart) return [];
  const tableHtml = html.slice(tableStart, tableEnd + '</table>'.length);

  const ratings: HemaRatingsRow[] = [];
  let weapon = '';
  const rowPattern = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let rowMatch: RegExpExecArray | null;
  while ((rowMatch = rowPattern.exec(tableHtml)) !== null) {
    const row = rowMatch[1] ?? '';
    const weaponMatch = row.match(/<strong[^>]*>([\s\S]*?)<\/strong>/i);
    if (weaponMatch) {
      weapon = cleanHtmlText(weaponMatch[1] ?? '');
      continue;
    }

    const cells = Array.from(row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)).map((match) =>
      cleanHtmlText(match[1] ?? ''),
    );
    if (cells.length < 4 || !weapon) continue;

    const category = (cells[0] ?? '').replace(/^-\s*/, '').trim();
    const lastCompeted = monthToIso(cells[1]) ?? null;
    const rank = parseCurrentRank(cells[2] ?? '');
    const weightedRating = parseCurrentWeightedRating(cells[3] ?? '');
    if (!category || weightedRating === null) continue;

    ratings.push({
      weapon,
      category,
      rank,
      weightedRating,
      lastCompeted,
    });
  }

  return ratings;
}

function extractHistoryMonths(lines: string[]): Map<string, string> {
  const result = new Map<string, string>();
  const start = lines.findIndex((line) => line.toLowerCase() === 'full rating histories');
  if (start < 0) return result;

  let category: string | null = null;
  for (const line of lines.slice(start + 1)) {
    if (/^[A-Za-z]+\s+\d{4}$/.test(line)) {
      if (category) result.set(normalizeToken(category), monthToIso(line) ?? line);
      continue;
    }
    if (
      !/^\d+(?:\.\d+)?$/.test(line) &&
      !line.toLowerCase().includes('island') &&
      line.length > 3
    ) {
      category = line;
    }
  }
  return result;
}

export function parseHemaRatingsDetailHtml(id: string, html: string): HemaRatingsProfile {
  const lines = htmlToLines(html);
  const historyMonths = extractHistoryMonths(lines);

  const headingMatch = html.match(/<h[12][^>]*>\s*([\s\S]*?)\s*<\/h[12]>/i);
  const name = headingMatch?.[1]
    ? decodeHtml(
        headingMatch[1]
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
    : (lines.find(
        (line) => !line.includes('HEMA Ratings') && !line.includes('Skip to main content'),
      ) ?? '');
  const clubLine = lines.find((line) => line.startsWith('Club '));
  const nationalityLine = lines.find((line) => line.startsWith('Nationality '));

  const ratings: HemaRatingsRow[] = parseCurrentRatingsTable(html);
  const ratingsHeader = lines.findIndex((line) => line.startsWith('Category Rank'));
  const recordStart = lines.findIndex(
    (line, idx) => idx > ratingsHeader && line.toLowerCase() === 'record',
  );
  const ratingLines = lines.slice(
    ratingsHeader + 1,
    recordStart > ratingsHeader ? recordStart : lines.length,
  );

  let weapon = '';
  if (ratings.length === 0) {
    for (const line of ratingLines) {
      if (line.startsWith('Category Rank')) continue;
      if (!line.startsWith('- ')) {
        weapon = line;
        continue;
      }

      const row = line
        .replace(/^-\s*/, '')
        .match(
          /^(.+?)\s+(\d+)(?:\s+\([^)]+\))?\s+(\d+(?:\.\d+)?)\s+\d+(?:\s+\([^)]+\))?\s+\d+(?:\.\d+)?/,
        );
      if (!row || !row[1] || !row[3]) continue;

      const category = row[1].trim();
      ratings.push({
        weapon,
        category,
        rank: row[2] ? parseInt(row[2], 10) : null,
        weightedRating: parseFloat(row[3]),
        lastCompeted: historyMonths.get(normalizeToken(category)) ?? null,
      });
    }
  }

  return {
    id,
    name,
    club: extractProfileTableField(html, 'Club') ?? clubLine?.replace(/^Club\s+/, '') ?? '',
    nationality:
      extractProfileTableField(html, 'Nationality') ??
      nationalityLine?.replace(/^Nationality\s+/, '') ??
      null,
    detailsUrl: `https://hemaratings.com/fighters/details/${id}/`,
    ratings,
  };
}

/**
 * `bestEffort` is for a screen that only paints a rating on a row (the participants list, a Pool
 * seat): a failed snapshot read then shows everyone unrated, and the reason is logged in words.
 * A draw or a seeding never sets it: for them a failed read must stop the draw (G1, ruling 1145).
 */
export interface RatingOptions {
  now?: Date;
  bestEffort?: boolean;
}

/** Our own words only (`databaseFailed`'s message or its fixed refusal), never the database's. */
function ownReason(error: unknown): string {
  if (isFailedRead(error)) return error.message;
  return error instanceof Error ? error.name : 'unknown';
}

@Injectable()
export class HemaRatingsService {
  private readonly logger = new Logger(HemaRatingsService.name);

  constructor(
    private readonly supabase: SupabaseService,
    /**
     * Optional so callers wiring the service without a BullMQ queue (tests,
     * read-only contexts) don't have to register the queue too. When absent,
     * `enqueueSync` throws a clear error.
     */
    @Optional()
    @InjectQueue(HEMA_RATINGS_QUEUE_NAME)
    private readonly syncQueue?: Queue,
  ) {}

  async search(query: string, limit = 5): Promise<HemaRatingsSearchResult[]> {
    const q = query.trim();
    if (!q) throw new BadRequestException('Query parameter "q" is required');

    const cappedLimit = Math.min(Math.max(limit, 1), 10);
    const { data, error } = await this.supabase.service
      .from('hema_ratings_snapshots')
      .select('fighters')
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw new Error(`HEMA Ratings snapshot read failed: ${error.message}`);
    if (!data) return [];

    const fighters = ((data as { fighters?: unknown }).fighters ?? []) as SnapshotFighter[];

    const matches = fighters
      .map((fighter) => ({ fighter, score: scoreFighter(fighter, q) }))
      .filter(({ fighter, score }) => score > 0 && fighter.id !== null && fighter.id !== undefined)
      .sort((a, b) => b.score - a.score || a.fighter.name.localeCompare(b.fighter.name))
      .slice(0, cappedLimit);

    // The kill switch is read only when some match would go upstream.
    const upstreamOff =
      matches.some(({ fighter }) => !fighter.nationality) &&
      (await isFlagEnabledDirect(this.supabase, 'disable_hema_sync'));

    return Promise.all(matches.map(({ fighter }) => this.searchResult(fighter, upstreamOff)));
  }

  /**
   * One search match, with its nationality. The snapshot acts as the cache: an
   * entry with a nationality comes straight back; otherwise the profile is
   * fetched and written back into the snapshot, unless `disable_hema_sync` is
   * on (ruling 100). Upstream failures degrade silently to `nationality: null`
   * so a flaky upstream never blocks the picker.
   */
  private async searchResult(
    fighter: SnapshotFighter,
    upstreamOff: boolean,
  ): Promise<HemaRatingsSearchResult> {
    const id = String(fighter.id);
    // Defend against HTML residue in stored snapshot rows. The sync
    // worker's parseHtml strips tags before decoding entities, so any
    // escaped anchors in the upstream listing arrive here as live
    // <a> tags or stray entity refs. cleanHtmlText (hema-ratings-html.ts)
    // decodes entities first, then strips tags, so an escaped tag goes too.
    const base: HemaRatingsSearchResult = {
      id,
      name: cleanHtmlText(fighter.name ?? ''),
      club: cleanHtmlText(fighter.club ?? ''),
      nationality: fighter.nationality ?? null,
      detailsUrl: `https://hemaratings.com/fighters/details/${id}/`,
    };
    if (base.nationality || upstreamOff) return base;
    try {
      const profile = await fetchHemaRatingsProfile(id);
      await this.patchSnapshotEntry(profile).catch(() => {
        /* persistence failures don't block the response */
      });
      return { ...base, nationality: profile.nationality ?? null };
    } catch {
      return base;
    }
  }

  /**
   * Re-fetch a single fighter's profile by raw HEMA Ratings ID (NOT a
   * global_persons UUID) and patch the latest snapshot in place. Used by
   * the participant-add finder so the picked fighter's snapshot is fresh
   * the next time anyone (search, registration, rating resolution)
   * touches it.
   *
   * Fire-and-forget at the caller: this is intentionally swallowed-error
   * — a transient hemaratings.com hiccup must never bubble up into the
   * participant form.
   */
  async syncByHemaRatingsId(hemaRatingsId: string): Promise<void> {
    // Honour the `disable_hema_sync` kill-switch via the direct-peek
    // helper to avoid pulling AdminFeatureFlagsService through DI —
    // AdminModule already imports HemaRatingsModule, so injecting the
    // service back would create a circular module graph.
    if (await isFlagEnabledDirect(this.supabase, 'disable_hema_sync')) return;
    try {
      const profile = await fetchHemaRatingsProfile(hemaRatingsId);
      await this.patchSnapshotEntry(profile);
    } catch {
      /* swallow — caller treats this as fire-and-forget */
    }
  }

  /**
   * Update the matching fighter entry in the latest snapshot row with a
   * freshly-fetched profile. Shared by refreshSingleFighter (super-admin
   * surface), syncByHemaRatingsId (org-staff surface), and the search
   * enrichment path. If no snapshot exists yet we silently skip — the
   * next full sync will write a fresh row.
   */
  private async patchSnapshotEntry(profile: HemaRatingsProfile): Promise<void> {
    const { data: latest, error: latestError } = await this.supabase.service
      .from('hema_ratings_snapshots')
      .select('id, fighters')
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    // The profile was read, and is answered: the stored copy waits for the next one.
    if (latestError)
      reportDatabaseFault(
        'the read of hema_ratings_snapshots',
        latestError,
        'hema-ratings/profile',
      );
    if (!latest) return;

    const row = latest as { id: string; fighters?: unknown };
    const fighters = (row.fighters ?? []) as SnapshotFighter[];
    const idx = fighters.findIndex((f) => String(f.id) === profile.id);
    const numericId = Number.parseInt(profile.id, 10);
    const enriched: SnapshotFighter = {
      id: Number.isFinite(numericId) ? numericId : profile.id,
      name: profile.name,
      club: profile.club,
      nationality: profile.nationality,
      detailsUrl: profile.detailsUrl,
      ratings: profile.ratings,
    };
    const nextFighters =
      idx >= 0
        ? [...fighters.slice(0, idx), enriched, ...fighters.slice(idx + 1)]
        : [...fighters, enriched];
    const { error } = await this.supabase.service
      .from('hema_ratings_snapshots')
      .update({ fighters: nextFighters as unknown as Record<string, unknown>[] })
      .eq('id', row.id);
    if (error)
      reportDatabaseFault('the write of hema_ratings_snapshots', error, 'hema-ratings/profile');
  }

  async getProfile(id: string): Promise<HemaRatingsProfileResponse> {
    const snapshot = await this.latestSnapshot();
    const profile = snapshot.fighters.find((fighter) => String(fighter.id) === id);

    if (!profile || !profile.ratings || profile.ratings.length === 0) {
      throw new NotFoundException(`HEMA Ratings profile ${id} not found`);
    }

    return {
      id,
      name: profile.name,
      club: profile.club ?? '',
      nationality: profile.nationality ?? null,
      detailsUrl: profile.detailsUrl ?? `https://hemaratings.com/fighters/details/${id}/`,
      syncedAt: snapshot.syncedAt,
      ratings: profile.ratings,
      byWeapon: ratingsByWeapon(profile.ratings, await this.weaponNames(true), new Date()),
    };
  }

  /**
   * Per-weapon rating time-series for the ranking-history chart, read from the
   * normalized hema_rating_history table (populated by the sync worker). Grouped
   * into one series per weapon+category, points sorted oldest → newest.
   */
  async getRatingHistory(hemaRatingsId: string): Promise<RatingHistorySeries[]> {
    const { data, error } = await this.supabase.service
      .from('hema_rating_history')
      .select('weapon, category, weighted_rating, rank, captured_at')
      .eq('hema_ratings_id', hemaRatingsId)
      .order('captured_at', { ascending: true });
    if (error) throw databaseFailed('the read of hema_rating_history', error);

    const byKey = new Map<string, RatingHistorySeries>();
    for (const row of data as Array<{
      weapon: string;
      category: string | null;
      weighted_rating: number | string;
      rank: number | null;
      captured_at: string;
    }>) {
      const category = row.category ?? '';
      const key = `${row.weapon}|${category}`;
      let series = byKey.get(key);
      if (!series) {
        series = { weapon: row.weapon, category, points: [] };
        byKey.set(key, series);
      }
      series.points.push({
        date: String(row.captured_at).slice(0, 10),
        rating: Number(row.weighted_rating),
        rank: row.rank ?? null,
      });
    }
    // Most-active weapons first (longest series).
    return [...byKey.values()].sort((a, b) => b.points.length - a.points.length);
  }

  async resolveWeightedRatings(
    hemaRatingsIds: string[],
    weapon: string | null | undefined,
    options: RatingOptions = {},
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>();
    if (!weapon || hemaRatingsIds.length === 0) return result;

    const snapshot = await this.latestSnapshotOrNone(options.bestEffort);
    const weaponNames = await this.ratingNames(weapon, options.bestEffort);
    const wanted = new Set(hemaRatingsIds);
    const now = options.now ?? new Date();

    for (const fighter of snapshot.fighters) {
      const id = String(fighter.id);
      if (!wanted.has(id)) continue;
      const rating = pickWeaponRating(fighter.ratings ?? [], weaponNames, now);
      if (rating) result.set(id, rating.weightedRating);
    }

    return result;
  }

  /**
   * The ratings (weighted + rank) of a list of people for each of `weapons`: `byId` for the linked
   * ones, `byName` for `names`, the people with no id. A name shared by 2+ fighters finds nobody
   * (`fightersByName`). The snapshot holds everybody on HEMA Ratings: it is read, and its names are
   * compared, once for all the weapons.
   */
  async resolveWeaponRatings(
    hemaRatingsIds: string[],
    names: string[],
    weapons: readonly string[],
    options: RatingOptions = {},
  ): Promise<Map<string, WeaponRatings>> {
    if (weapons.length === 0) return new Map();

    const snapshot = await this.latestSnapshotOrNone(options.bestEffort);
    const catalog = await this.weaponNames(options.bestEffort);
    const now = options.now ?? new Date();

    const wantedIds = new Set(hemaRatingsIds);
    const linked = new Map(
      snapshot.fighters.map((f) => [String(f.id), f] as const).filter(([id]) => wantedIds.has(id)),
    );
    const named = fightersByName(snapshot.fighters, names);

    return new Map(
      weapons.map((weapon) => {
        const headings = ratingNamesOf(catalog, weapon);
        const rated = (people: Map<string, SnapshotFighter>) =>
          new Map(
            [...people].flatMap(([key, fighter]): Array<[string, WeaponRating]> => {
              const rating = pickWeaponRating(fighter.ratings ?? [], headings, now);
              return rating ? [[key, rating]] : [];
            }),
          );
        return [weapon, { byId: rated(linked), byName: rated(named) }];
      }),
    );
  }

  // ── Admin surface ────────────────────────────────────────────────────────

  /**
   * Returns every live global_person currently tracked in HEMA Ratings (has a
   * non-null `hema_ratings_id`; a merged-away one keeps its number), joined with their latest
   * profile from the most-recent snapshot. Used by the super-admin "HEMA Ratings" page.
   */
  async listTrackedFighters(): Promise<TrackedFighterRow[]> {
    const { data: persons, error: personsErr } = await applyReachable(
      this.supabase.service
        .from('global_persons')
        .select(
          'id, slug, display_name, given_name, family_name, hema_ratings_id, photo_url, club_id, clubs(name)',
        ),
    )
      .not('hema_ratings_id', 'is', null)
      .order('family_name', { ascending: true });
    if (personsErr) throw databaseFailed('the read of global_persons', personsErr);

    type Row = {
      id: string;
      slug: string | null;
      display_name: string | null;
      given_name: string | null;
      family_name: string | null;
      hema_ratings_id: string;
      photo_url: string | null;
      club_id: string | null;
      clubs?: { name: string | null } | Array<{ name: string | null }> | null;
    };
    const rows = (persons ?? []) as Row[];
    if (rows.length === 0) return [];

    // Latest snapshot is best-effort — if it's missing we still surface the
    // tracked-fighter list so the operator can see who's tracked even before
    // the first sync has landed.
    let snapshot: { fighters: SnapshotFighter[]; syncedAt: string } | null = null;
    try {
      snapshot = await this.latestSnapshot();
    } catch {
      snapshot = null;
    }
    const profileById = new Map<string, SnapshotFighter>();
    for (const fighter of snapshot?.fighters ?? []) {
      if (fighter.id !== null && fighter.id !== undefined) {
        profileById.set(String(fighter.id), fighter);
      }
    }

    return rows.map((row): TrackedFighterRow => {
      const profile = profileById.get(row.hema_ratings_id);
      const ratings = profile?.ratings ?? [];
      const lastCompeted =
        ratings
          .map((r) => r.lastCompeted)
          .filter((d): d is string => Boolean(d))
          .sort((a, b) => (a < b ? 1 : -1))[0] ?? null;
      const club = Array.isArray(row.clubs) ? row.clubs[0] : row.clubs;
      const displayName =
        row.display_name?.trim() ||
        `${row.given_name ?? ''} ${row.family_name ?? ''}`.trim() ||
        row.hema_ratings_id;

      return {
        globalPersonId: row.id,
        slug: row.slug,
        displayName,
        givenName: row.given_name,
        familyName: row.family_name,
        clubName: club?.name ?? null,
        photoUrl: row.photo_url,
        hemaRatingsId: row.hema_ratings_id,
        syncedAt: snapshot?.syncedAt ?? null,
        ratings,
        lastCompeted,
        profileMissing: !profile || ratings.length === 0,
      };
    });
  }

  /** Last N sync runs, newest first. */
  async getSyncHistory(limit = 10): Promise<SyncHistoryEntry[]> {
    const capped = Math.min(Math.max(limit, 1), 50);
    const { data, error } = await this.supabase.service
      .from('hema_ratings_snapshots')
      .select('id, synced_at, fighter_count')
      .order('synced_at', { ascending: false })
      .limit(capped);
    if (error) throw databaseFailed('the read of hema_ratings_snapshots', error);
    return ((data ?? []) as Array<{ id: string; synced_at: string; fighter_count: number }>).map(
      (row) => ({ id: row.id, syncedAt: row.synced_at, fighterCount: row.fighter_count }),
    );
  }

  /**
   * Enqueue an immediate sync run. The same BullMQ queue + job name as the
   * daily 03:30 UTC cron — the worker processor picks this up alongside the
   * scheduled jobs.
   */
  async enqueueSync(actorUserId: string): Promise<{ jobId: string }> {
    if (!this.syncQueue) {
      throw new BadRequestException('HEMA Ratings sync queue is not available');
    }
    const job = await this.syncQueue.add(
      HEMA_RATINGS_SYNC_JOB,
      { triggeredBy: actorUserId, triggeredAt: new Date().toISOString() },
      { removeOnComplete: 10, removeOnFail: 10 },
    );
    return { jobId: String(job.id ?? '') };
  }

  /**
   * Re-fetch a single fighter's profile from hemaratings.com and patch the
   * latest snapshot in place. Lets operators see fresh data for one fighter
   * without waiting for (or kicking off) a full ~30k-row sync.
   *
   * Mutating the latest snapshot is the simplest carrier — the next full sync
   * will overwrite the row anyway, and the JSONB patch is small.
   */
  async refreshSingleFighter(globalPersonId: string): Promise<{
    hemaRatingsId: string;
    ratings: HemaRatingsRow[];
  }> {
    const { data: person, error: personErr } = await this.supabase.service
      .from('global_persons')
      .select('id, hema_ratings_id')
      .eq('id', globalPersonId)
      .maybeSingle();
    if (personErr) throw databaseFailed('the read of global_persons', personErr);
    if (!person) throw new NotFoundException(`Global person ${globalPersonId} not found`);
    const hemaRatingsId = (person as { hema_ratings_id: string | null }).hema_ratings_id;
    if (!hemaRatingsId) {
      throw new BadRequestException(
        `Global person ${globalPersonId} has no hema_ratings_id — nothing to refresh`,
      );
    }

    const profile = await fetchHemaRatingsProfile(hemaRatingsId);
    await this.patchSnapshotEntry(profile);
    return { hemaRatingsId, ratings: profile.ratings };
  }

  /**
   * Synchronously probe hemaratings.com so the admin page can flag upstream
   * outages. Single GET with a short timeout — body discarded.
   */
  async checkHealth(): Promise<HemaRatingsHealthResult> {
    const startedAt = Date.now();
    try {
      const response = await fetch(HEMA_RATINGS_INDEX_URL, {
        method: 'HEAD',
        headers: { 'User-Agent': HEMA_RATINGS_USER_AGENT },
        signal: AbortSignal.timeout(5_000),
      });
      return {
        ok: response.ok,
        status: response.status,
        latencyMs: Date.now() - startedAt,
      };
    } catch (err) {
      return {
        ok: false,
        status: null,
        latencyMs: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * The latest snapshot, or an empty one before the first sync has landed (a known state: nobody is
   * rated, a draw runs in seed order). Only "no snapshot row" is that state: a failed read still
   * throws, so a by-rating draw never runs in seed order in silence.
   */
  private async latestSnapshotOrNone(
    bestEffort = false,
  ): Promise<{ fighters: SnapshotFighter[]; syncedAt: string }> {
    try {
      return await this.latestSnapshot();
    } catch (error) {
      if (error instanceof NotFoundException) return { fighters: [], syncedAt: '' };
      if (!bestEffort) throw error;
      this.logger.warn(
        `ratings shown unrated, the snapshot could not be read: ${ownReason(error)}`,
      );
      return { fighters: [], syncedAt: '' };
    }
  }

  /**
   * The names a rating row of `weapon` may be headed by. A failed catalogue read throws, as the
   * snapshot's does: a weapon HEMA Ratings writes another way would draw everybody as unrated.
   */
  private async ratingNames(weapon: string, bestEffort = false): Promise<string[]> {
    return ratingNamesOf(await this.weaponNames(bestEffort), weapon);
  }

  /** The catalogue's names; with `bestEffort`, none when the read fails. */
  private async weaponNames(bestEffort = false): Promise<WeaponNames[]> {
    try {
      return await readWeaponNames(this.supabase.service);
    } catch (error) {
      if (!bestEffort) throw error;
      this.logger.warn(
        `ratings matched on the weapon's own name, the weapon catalogue could not be read: ${ownReason(error)}`,
      );
      return [];
    }
  }

  private async latestSnapshot(): Promise<{ fighters: SnapshotFighter[]; syncedAt: string }> {
    const { data, error } = await this.supabase.service
      .from('hema_ratings_snapshots')
      .select('fighters, synced_at')
      .order('synced_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // A failed read is a fault, not "no snapshot": it must not pass for "nobody is rated".
    if (error) throw databaseFailed('the read of hema_ratings_snapshots', error);
    if (!data) throw new NotFoundException('No HEMA Ratings snapshot found');

    const row = data as { fighters?: unknown; synced_at?: string };
    return {
      fighters: (row.fighters ?? []) as SnapshotFighter[],
      syncedAt: row.synced_at ?? '',
    };
  }
}
