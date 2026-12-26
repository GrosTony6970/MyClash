import type { SupabaseClient } from '@supabase/supabase-js';
import { boutOutcomes, type BoutOutcome } from '@myclash/rulesets';
import { sideKey } from '@myclash/types/side-key';
import { READ_PAGE, inListChunks } from '../../common/postgrest-in-list';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { databaseFailed } from '../../common/database-failed';
import type { PoolTier } from '@myclash/types/tournament-format';

/**
 * The schedule board's reads (ruling 1138). PostgREST can cut a read at 1,000 rows and says nothing,
 * and a long `.in()` list outgrows the request line, so no read here names every id at once:
 *
 * - the bouts are read page after page by id, one piece of Phases at a time, then put in the
 *   board's order here (a page by id has no other order);
 * - the pools, bracket slots and Swiss rounds are read in pieces of `IN_LIST_MAX` ids (one row
 *   per id, so a piece never reaches the cut);
 * - the names view has one row per bout and no `id`, so it is read in pieces, not paged.
 *
 * A refused read fails through `databaseFailed`, never a board missing rows.
 */

export interface MatchRow {
  id: string;
  match_number_label: string | null;
  status: string | null;
  lice_id: string | null;
  scheduled_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  phase_id: string | null;
  pool_id: string | null;
  bracket_slot_id: string | null;
  swiss_round_id: string | null;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  winner_registration_id: string | null;
  winner_team_id: string | null;
  end_reason: string | null;
  planned_duration_override_minutes: number | null;
  pinned: boolean;
}

export interface PoolRow {
  id: string;
  name: string;
  tier: PoolTier | null;
  sort_order: number | null;
}

interface BracketSlotRow {
  id: string;
  round: number | null;
  source_a_type: string | null;
  source_a_ref: string | null;
  source_b_type: string | null;
  source_b_ref: string | null;
}

export interface BracketSlotSourceInfo {
  round: number | null;
  sourceAType: string | null;
  sourceARef: string | null;
  sourceBType: string | null;
  sourceBRef: string | null;
}

interface ViewNameRow {
  match_id: string;
  red_name: string | null;
  blue_name: string | null;
}

export const BOARD_MATCH_SELECT =
  'id, match_number_label, status, lice_id, scheduled_at, started_at, ended_at, phase_id, pool_id, bracket_slot_id, swiss_round_id, red_registration_id, blue_registration_id, red_team_id, blue_team_id, winner_registration_id, winner_team_id, end_reason, planned_duration_override_minutes, pinned';

/**
 * Each side's result (ruling 1131): the board cuts a bracket for a person at the bout that put
 * her side out. From the stored winner and the end reason (`boutOutcomes`), never the scores: a
 * forfeit can win on fewer points. Null until the bout is completed.
 */
export function boardOutcome(m: MatchRow): { red: BoutOutcome; blue: BoutOutcome } | null {
  if (m.status !== 'completed') return null;
  return boutOutcomes({
    winnerSideId: sideKey(m.winner_registration_id, m.winner_team_id),
    redSideId: sideKey(m.red_registration_id, m.red_team_id),
    blueSideId: sideKey(m.blue_registration_id, m.blue_team_id),
    endReason: m.end_reason,
  });
}

/** The database sorts text under ICU `fr-FR` (`infra/docker-compose.prod.yml`): so does the board. */
const LABEL_ORDER = new Intl.Collator('fr-FR');

/** A placed bout's instant; a bout not placed (or a value that is no date) has none. */
function instantOf(scheduledAt: string | null): number | null {
  if (scheduledAt === null) return null;
  const instant = Date.parse(scheduledAt);
  return Number.isNaN(instant) ? null : instant;
}

/**
 * The board's order, as the SQL gave it before the read was paged: by instant (never by text: an
 * offset can spell one moment two ways), placed before unplaced, then by label with a missing
 * label last, then by id so the order is the same on every read.
 */
export function boardOrder(a: MatchRow, b: MatchRow): number {
  const at = instantOf(a.scheduled_at);
  const bt = instantOf(b.scheduled_at);
  if (at !== bt) {
    if (at === null) return 1;
    if (bt === null) return -1;
    return at - bt;
  }
  const al = a.match_number_label;
  const bl = b.match_number_label;
  if (al !== bl) {
    if (al === null) return 1;
    if (bl === null) return -1;
    const byLabel = LABEL_ORDER.compare(al, bl);
    if (byLabel !== 0) return byLabel;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** A refused page or read answers through `databaseFailed`; any other throw passes on. */
function refused(err: unknown): never {
  if (err instanceof PageReadFailed)
    throw databaseFailed('a paged read of the schedule board', err);
  throw err;
}

/** Every bout of these Phases, in the board's order. */
export async function readBoardMatches(
  db: SupabaseClient,
  phaseIds: readonly string[],
): Promise<MatchRow[]> {
  try {
    const rows = await readEveryRowInChunks<string, MatchRow & Record<string, unknown>>(
      phaseIds,
      (piece, after) => {
        const query = db
          .from('matches')
          .select(BOARD_MATCH_SELECT)
          .in('phase_id', piece)
          .order('id', { ascending: true });
        return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      },
    );
    return rows.sort(boardOrder);
  } catch (err) {
    return refused(err);
  }
}

/**
 * The rows of a read that names its ids in an `.in()`, piece after piece. `what` names the read
 * ("the read of pools"): the one clue a failed piece leaves in the log (`databaseFailed`).
 */
async function readInPieces<T>(
  ids: readonly string[],
  what: string,
  read: (piece: string[]) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
): Promise<T[]> {
  const rows: T[] = [];
  for (const piece of inListChunks(ids)) {
    const { data, error } = await read(piece);
    if (error) throw databaseFailed(what, error);
    rows.push(...(data ?? []));
  }
  return rows;
}

/** Pool name and order feed the canonical roundCode and the per-pool tint; its level, the card. */
export async function readPools(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Map<string, PoolRow>> {
  const rows = await readInPieces<PoolRow>(ids, 'the read of pools', (piece) =>
    db.from('pools').select('id, name, tier, sort_order').in('id', piece).limit(piece.length),
  );
  return new Map(rows.map((p) => [p.id, p]));
}

/** Bracket round and sources: they feed the roundCode, and who an empty side waits for. */
export async function readBracketSlotSources(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Map<string, BracketSlotSourceInfo>> {
  const rows = await readInPieces<BracketSlotRow>(ids, 'the read of bracket_slots', (piece) =>
    db
      .from('bracket_slots')
      .select('id, round, source_a_type, source_a_ref, source_b_type, source_b_ref')
      .in('id', piece)
      .limit(piece.length),
  );
  return new Map(
    rows.map((s) => [
      s.id,
      {
        round: s.round,
        sourceAType: s.source_a_type,
        sourceARef: s.source_a_ref,
        sourceBType: s.source_b_type,
        sourceBRef: s.source_b_ref,
      },
    ]),
  );
}

/** A Swiss match reads LSW-S3-M2 on the grid: this gives the round number. */
export async function readSwissRoundNumbers(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Map<string, number>> {
  const rows = await readInPieces<{ id: string; round_number: number }>(
    ids,
    'the read of swiss_rounds',
    (piece) =>
      db.from('swiss_rounds').select('id, round_number').in('id', piece).limit(piece.length),
  );
  return new Map(rows.map((r) => [r.id, r.round_number]));
}

/**
 * Both fighters' names per bout, from the canonical tournament-matches view (the same
 * registrations→persons join the public pool view uses). One row per bout, keyed by match id.
 */
export async function readFighterNames(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Map<string, { red: string | null; blue: string | null }>> {
  const rows = await readInPieces<ViewNameRow>(
    matchIds,
    'the read of vw_tournament_query_matches',
    (piece) =>
      db
        .from('vw_tournament_query_matches')
        .select('match_id, red_name, blue_name')
        .in('match_id', piece)
        .limit(piece.length),
  );
  return new Map(
    rows.map((r) => [
      r.match_id,
      { red: r.red_name?.trim() || null, blue: r.blue_name?.trim() || null },
    ]),
  );
}
