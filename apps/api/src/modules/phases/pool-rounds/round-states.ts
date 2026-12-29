import type { SupabaseClient } from '@supabase/supabase-js';
import { PickDoesNotFit, type StepField } from '@myclash/rules/results';
import type {
  PoolLine,
  PoolRound,
  PoolRoundAgreement,
  PoolRoundState,
  PoolRoundTie,
  PoolTier,
  TournamentFormat,
} from '@myclash/types/tournament-format';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { databaseFailed } from '../../../common/database-failed';
import { roundCodeFromMatchRow } from '../../matches/round-code.helper';
import { countStillIn, storedKindOf } from '../entrant-reads';
import {
  formatOfTournament,
  isDrawn,
  phaseOfRound,
  poolPhasesOf,
  type PoolPhase,
} from '../pool-phases';
import { outSinceByEntrantOf } from '../out-entrants';
import { roundAgreement } from './round-agreement';
import { roundCut } from './round-cut';
import { plannedTiers } from './round-field';

/** The ranking after a round: `PoolRoundsService.rankingAfter`. */
export type RankingAfterRead = (tournamentId: string, round: PoolRound) => Promise<RankingAfter>;

/** The bout statuses that end a bout. */
const ENDED = '(completed,voided)';
/** The bout statuses of a bout that started. */
const STARTED: readonly string[] = ['running', 'paused', 'completed'];

interface PoolRow {
  name: string;
  sort_order: number | null;
  tier: PoolTier | null;
  pool_members: Array<{ registration_id: string | null }> | null;
  matches: Array<{
    match_number_label: string | null;
    scheduled_at: string | null;
    status: string | null;
    lices: { name?: string | null } | null;
  }> | null;
}

/**
 * Each pool round of the format as the Pools page shows it (S2 part 2, Task 10): missing, prepared
 * or drawn, its Fighters and Pools, the bouts left in the round before, and the codes of its bouts
 * with no time. A round not drawn whose round before is over names the ties that wait for a pick;
 * a drawn round says whether it still agrees with who goes on now, and its repeated bouts.
 */
export async function poolRoundStates(
  db: SupabaseClient,
  rankingAfter: RankingAfterRead,
  tournamentId: string,
): Promise<PoolRoundState[]> {
  // A team Tournament's rounds count its teams (ruling 1427).
  const kind = await storedKindOf(db, tournamentId);
  const [format, phases, stillIn, codeInputs, out] = await Promise.all([
    formatOfTournament(db, tournamentId),
    poolPhasesOf(db, tournamentId),
    countStillIn(db, tournamentId, kind),
    codeInputsOf(db, tournamentId),
    outSinceByEntrantOf(db, tournamentId, kind),
  ]);
  const cutOf = (round: PoolRound, phase: PoolPhase | undefined, left: number | null) =>
    round === 1 || left !== 0
      ? Promise.resolve({ ties: [], agrees: null })
      : cutState(rankingAfter, { tournamentId, format, round, phase, out: new Set(out.keys()) });
  const rounds = Array.from({ length: format.poolRounds }, (_, i) => (i + 1) as PoolRound);
  return Promise.all(
    rounds.map(async (round): Promise<PoolRoundState> => {
      const phase = phaseOfRound(phases, round);
      const before = round === 1 ? undefined : phaseOfRound(phases, (round - 1) as PoolRound);
      const [pools, boutsLeftBefore] = await Promise.all([
        phase ? poolsOf(db, phase.id) : Promise.resolve([]),
        round === 1 ? Promise.resolve(null) : boutsLeft(db, before),
      ]);
      const drawn = phase !== undefined && isDrawn(phase);
      const { ties, agrees } = await cutOf(round, phase, boutsLeftBefore);
      const record = drawRecordOf(phase);
      return {
        round,
        state: !phase ? 'missing' : drawn ? 'drawn' : 'prepared',
        ...fightersOf(format, stillIn, round, drawn ? pools : null),
        pools: pools.length,
        boutsLeftBefore,
        ties,
        agrees,
        repeatedBouts: drawn && round > 1 ? record.repeatedBouts : null,
        boutsWithoutTime: withoutTime(pools, codeInputs),
        started: pools.some((pool) =>
          (pool.matches ?? []).some((bout) => STARTED.includes(bout.status ?? '')),
        ),
        poolLines: pools.map(poolLineOf),
      };
    }),
  );
}

/**
 * The draw a round stores (`config_json.draw`, 0315): who was drawn, the picks (one per part), the
 * pairs met, how, what was kept apart (null: a record without it), and with which seed (a draw again at
 * random keeps the seed, ruling 1436).
 */
export function drawRecordOf(phase: PoolPhase | undefined) {
  const draw = (phase?.config['draw'] ?? {}) as {
    field?: string[];
    tiePicks?: string[][];
    repeatedBouts?: number;
    tiers?: { upper: string[]; lower: string[] };
    how?: string;
    keepMetApart?: boolean;
    keepClubsApart?: boolean;
    seed?: number;
  };
  return {
    field: draw.field ?? [],
    tiePicks: draw.tiePicks ?? [],
    repeatedBouts: draw.repeatedBouts ?? 0,
    tiers: draw.tiers ?? null,
    how: draw.how ?? null,
    keepMetApart: draw.keepMetApart ?? null,
    keepClubsApart: draw.keepClubsApart ?? null,
    seed: typeof draw.seed === 'number' ? draw.seed : null,
  };
}

/**
 * The tie a draw waits for (a round not drawn), or whether a drawn round still agrees with who goes
 * on now: read with its stored pick, its drawn Fighters who went out since counted as in.
 */
async function cutState(
  rankingAfter: RankingAfterRead,
  at: {
    tournamentId: string;
    format: TournamentFormat;
    round: PoolRound;
    phase: PoolPhase | undefined;
    out: Set<string>;
  },
): Promise<{ ties: PoolRoundTie[]; agrees: PoolRoundAgreement | null }> {
  const after = await rankingAfter(at.tournamentId, (at.round - 1) as PoolRound);
  if (!after.roundOver) return { ties: [], agrees: null };
  if (!at.phase || !isDrawn(at.phase)) {
    const cut = roundCut(after, at.format, at.round, at.out);
    return { ties: waitingTies(cut), agrees: null };
  }
  const { field, tiePicks, tiers } = drawRecordOf(at.phase);
  // Who the draw put where (never the seats: a move-up changes them, not the draw).
  const placed = tiers ?? { upper: field, lower: [] };
  const drawn = new Set(field);
  const out = new Set([...at.out].filter((id) => !drawn.has(id)));
  try {
    const cut = roundCut(after, at.format, at.round, out, tiePicks);
    const now = cut.waiting === null ? { upper: cut.upper, lower: cut.lower } : null;
    return { ties: [], agrees: roundAgreement(placed, now, tiers !== null) };
  } catch (error) {
    if (!(error instanceof PickDoesNotFit)) throw error;
    return { ties: [], agrees: roundAgreement(placed, null, tiers !== null) };
  }
}

/** The ties that wait for a pick, with their line: the one waiting part's, or none. */
function waitingTies(cut: StepField): PoolRoundTie[] {
  const waiting = cut.waiting;
  if (waiting === null) return [];
  return waiting.ties.map((tie) => ({ ...tie, into: waiting.into, part: waiting.part }));
}

/**
 * A round's Fighters, and in a round with levels (the cut before it has them, S2 part 3) its Upper
 * and Lower ones: seated once drawn (`pools`), planned before.
 */
function fightersOf(
  format: TournamentFormat,
  stillIn: number,
  round: PoolRound,
  pools: readonly PoolRow[] | null,
): Pick<PoolRoundState, 'fighters' | 'tiers'> {
  const planned = plannedTiers(format, stillIn, round);
  const fighters = pools
    ? pools.reduce((n, pool) => n + (pool.pool_members ?? []).length, 0)
    : planned.upper + planned.lower;
  const tiers = pools ? seatsByTier(pools) : planned;
  return { fighters, tiers: round > 1 && format.cuts[round - 2]?.tiers ? tiers : null };
}

/** A drawn round's Fighters by the level of their Pool. */
function seatsByTier(pools: readonly PoolRow[]): { upper: number; lower: number } {
  const count = (tier: PoolTier) =>
    pools
      .filter((pool) => pool.tier === tier)
      .reduce((n, pool) => n + (pool.pool_members ?? []).length, 0);
  return { upper: count('upper'), lower: count('lower') };
}

/** What the bouts' codes take from the Tournament: its weapon, or its name when it has none. */
type CodeInputs = { weapon: string | null; name: string | null };

async function codeInputsOf(db: SupabaseClient, tournamentId: string): Promise<CodeInputs> {
  const { data, error } = await db
    .from('tournaments')
    .select('weapon, name')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  const row = data as Partial<CodeInputs> | null;
  return { weapon: row?.weapon ?? null, name: row?.name ?? null };
}

/** One round's Pools, with their seats and bouts: a round holds a few dozen Pools. */
async function poolsOf(db: SupabaseClient, phaseId: string): Promise<PoolRow[]> {
  const { data, error } = await db
    .from('pools')
    .select(
      'name, sort_order, tier, pool_members(registration_id), matches(match_number_label, scheduled_at, status, lices(name))',
    )
    .eq('phase_id', phaseId)
    .order('sort_order', { ascending: true });
  if (error) throw databaseFailed('the read of pools', error);
  return (data ?? []) as PoolRow[];
}

/** The bouts of the round before neither completed nor voided; counted, never cut at 1000. */
async function boutsLeft(db: SupabaseClient, before: PoolPhase | undefined): Promise<number> {
  if (!before) return 0;
  const { count, error } = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('phase_id', before.id)
    .not('status', 'in', ENDED);
  if (error) throw databaseFailed('the read of matches', error);
  return count ?? 0;
}

/**
 * A Pool as the page lists it. Before the draw its seats are the round-robin its bouts were made
 * for: n seats make n(n-1)/2 bouts. Its first bout is the earliest placed one.
 */
function poolLineOf(pool: PoolRow): PoolLine {
  const bouts = pool.matches ?? [];
  const members = (pool.pool_members ?? []).length;
  const seats = members > 0 ? members : Math.round((1 + Math.sqrt(1 + 8 * bouts.length)) / 2);
  const first = bouts
    .filter((bout) => bout.scheduled_at !== null)
    .sort((a, b) => a.scheduled_at!.localeCompare(b.scheduled_at!))[0];
  return {
    name: pool.name,
    tier: pool.tier ?? null,
    seats: bouts.length === 0 && members === 0 ? 0 : seats,
    piste: first?.lices?.name ?? null,
    startsAt: first?.scheduled_at ?? null,
  };
}

/** The codes of the round's bouts with no time, as every screen names a bout. */
function withoutTime(pools: readonly PoolRow[], tournaments: CodeInputs): string[] {
  return pools.flatMap((pool) =>
    (pool.matches ?? [])
      .filter((bout) => bout.scheduled_at === null)
      .map((bout) =>
        roundCodeFromMatchRow({
          match_number_label: bout.match_number_label,
          pools: { sort_order: pool.sort_order },
          phases: { config_json: null, tournaments },
        }),
      )
      .sort(),
  );
}
