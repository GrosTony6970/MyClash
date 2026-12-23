import { apiRequest, failureMessage, type ApiFailure } from '@myclash/api-client';
import { POOL_SIZES, type PoolRound } from '@myclash/types/tournament-format';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

/** How round 2's Pools are made, as the Pools page asks (`DrawRoundDto`). */
export interface DrawChoices {
  how: 'balanced' | 'by-strength' | 'random';
  keepMetApart: boolean;
  keepClubsApart: boolean;
}

/** A number of Pools or a Pool size, typed; both empty: Pools of about eight. */
export interface PoolsSize {
  poolCount: string;
  targetSize: string;
}

/** The Upper (or only) Pools' size, and the Lower Pools' in a round with levels (S2 part 3). */
export interface RoundSize extends PoolsSize {
  lower: PoolsSize;
}

/**
 * The size a prepare or a first draw sends: the number of Pools first, else the size; in a round
 * with levels the Lower Pools' too (`lower`).
 */
export function sizeBody(
  size: RoundSize,
  tiered = false,
): {
  poolCount?: number;
  targetSize?: number;
  lower?: { poolCount?: number; targetSize?: number };
} {
  return { ...poolsBody(size), ...(tiered ? { lower: poolsBody(size.lower) } : {}) };
}

function poolsBody(size: PoolsSize): { poolCount?: number; targetSize?: number } {
  const count = Number(size.poolCount);
  if (size.poolCount.trim() !== '' && Number.isInteger(count) && count >= 1) {
    return { poolCount: count };
  }
  const target = Number(size.targetSize);
  if (size.targetSize.trim() !== '' && Number.isInteger(target) && target >= 1) {
    return { targetSize: target };
  }
  return {};
}

/**
 * Whether a body sends a Pool size outside 3 to 12 (ruling 68, `POOL_SIZES`): the page says the
 * rule in her words and sends nothing, where the API would refuse in English.
 */
export function sizeOutsideRule(body: {
  targetSize?: number;
  lower?: { targetSize?: number };
}): boolean {
  const outside = (size: number | undefined) =>
    size !== undefined && (size < POOL_SIZES.min || size > POOL_SIZES.max);
  return outside(body.targetSize) || outside(body.lower?.targetSize);
}

const roundPath = (tournamentId: string, round: PoolRound, step: 'prepare' | 'draw') =>
  `/api/v1/tournaments/${tournamentId}/pool-rounds/${round}/${step}`;

export const prepareRound = (
  tournamentId: string,
  round: PoolRound,
  size: RoundSize,
  tiered = false,
) =>
  apiRequest(apiUrl, roundPath(tournamentId, round, 'prepare'), {
    method: 'POST',
    body: sizeBody(size, tiered),
  });

/**
 * The draw. `again`: the round's `drawnAt` as the page read it, a string sent back as it came
 * (a Date would drop its microseconds, and the round would read as drawn meanwhile), and the count
 * of fought bouts it discards, which its owner confirmed.
 */
export const drawRound = (
  tournamentId: string,
  round: PoolRound,
  body: DrawChoices & {
    /** One pick per part read, the waiting tie's at its part (S2 part 3). */
    tiePicks?: string[][];
    poolCount?: number;
    targetSize?: number;
    lower?: { poolCount?: number; targetSize?: number };
    again?: { drawnAt: string; discardScoredResults?: number };
  },
) => apiRequest(apiUrl, roundPath(tournamentId, round, 'draw'), { method: 'POST', body });

export const deleteRound = (tournamentId: string, round: PoolRound) =>
  apiRequest(apiUrl, `/api/v1/tournaments/${tournamentId}/pools?round=${round}`, {
    method: 'DELETE',
  });

/** The refusals of a round's writes and of a reserve, by the code the API names. */
const REFUSALS: Readonly<Record<string, string>> = {
  round_not_over: 'organizer.pools.rounds.refusal.round_not_over',
  tie_at_cut: 'organizer.pools.rounds.refusal.tie_at_cut',
  tie_pick_stale: 'organizer.pools.rounds.refusal.tie_pick_stale',
  round_already_drawn: 'organizer.pools.rounds.refusal.round_already_drawn',
  round_not_drawn: 'organizer.pools.rounds.refusal.round_not_drawn',
  round_changed_meanwhile: 'organizer.pools.rounds.refusal.round_changed_meanwhile',
  round_already_prepared: 'organizer.pools.rounds.refusal.round_already_prepared',
  round_not_in_format: 'organizer.pools.rounds.refusal.round_not_in_format',
  round_before_missing: 'organizer.pools.rounds.refusal.round_before_missing',
  later_round_drawn: 'organizer.pools.rounds.refusal.later_round_drawn',
  // Generate Pools (`generate-pools-write.ts`): another write of the Tournament came first.
  pools_changed_meanwhile: 'organizer.pools.rounds.refusal.pools_changed_meanwhile',
  // Any draw, and Generate Pools: the Tournament's stored format is damaged (`format-damaged.ts`).
  format_damaged: 'organizer.pools.rounds.refusal.format_damaged',
  later_round_exists: 'organizer.pools.rounds.refusal.later_round_exists',
  pool_size_below_two: 'organizer.pools.rounds.refusal.pool_size_below_two',
  seat_gone: 'organizer.pools.rounds.refusal.seat_gone',
  reserve_taken: 'organizer.pools.rounds.refusal.reserve_taken',
  reserve_round_one: 'organizer.pools.rounds.refusal.reserve_round_one',
  seat_round_over: 'organizer.pools.rounds.refusal.seat_round_over',
  seat_started: 'organizer.pools.rounds.refusal.seat_started',
  seat_forfeit_recorded: 'organizer.pools.rounds.refusal.seat_forfeit_recorded',
  round_has_no_tiers: 'organizer.pools.rounds.refusal.round_has_no_tiers',
  move_up_gone: 'organizer.pools.rounds.refusal.move_up_gone',
  move_up_taken: 'organizer.pools.rounds.refusal.move_up_taken',
  move_up_out: 'organizer.pools.rounds.refusal.move_up_out',
  move_up_round_over: 'organizer.pools.rounds.refusal.move_up_round_over',
  move_up_started: 'organizer.pools.rounds.refusal.move_up_started',
  move_up_forfeit_recorded: 'organizer.pools.rounds.refusal.move_up_forfeit_recorded',
  move_up_not_tiers: 'organizer.pools.rounds.refusal.move_up_not_tiers',
  round_tiers_not_prepared: 'organizer.pools.rounds.refusal.round_tiers_not_prepared',
  draw_leaves_no_pool: 'organizer.pools.rounds.refusal.draw_leaves_no_pool',
  // Delete one Pool (`last-upper-pool.ts`).
  last_upper_pool: 'organizer.pools.rounds.refusal.last_upper_pool',
  // Add Pool (`phases.service.ts`, read by the page's Add Pool through `refusalSentence`).
  round_has_tiers: 'organizer.pools.rounds.refusal.round_has_tiers',
};

/** The refusals whose sentence names a Fighter, said to a team Tournament (slice 6 part 2). */
const TEAM_REFUSALS: Readonly<Record<string, string>> = {
  tie_at_cut: 'organizer.pools.rounds.refusalTeams.tie_at_cut',
  pool_size_below_two: 'organizer.pools.rounds.refusalTeams.pool_size_below_two',
  seat_gone: 'organizer.pools.rounds.refusalTeams.seat_gone',
  seat_started: 'organizer.pools.rounds.refusalTeams.seat_started',
  seat_forfeit_recorded: 'organizer.pools.rounds.refusalTeams.seat_forfeit_recorded',
  move_up_gone: 'organizer.pools.rounds.refusalTeams.move_up_gone',
  move_up_out: 'organizer.pools.rounds.refusalTeams.move_up_out',
  move_up_started: 'organizer.pools.rounds.refusalTeams.move_up_started',
  move_up_forfeit_recorded: 'organizer.pools.rounds.refusalTeams.move_up_forfeit_recorded',
};

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** The code of a refusal; undefined for another failure. */
export const codeOf = (r: ApiFailure): string | undefined =>
  r.kind === 'http' ? (r.code ?? undefined) : undefined;

/**
 * A named refusal in the reader's words, by its code (to a team Tournament, its team twin when it has
 * one); undefined for one with no words here.
 */
export function namedRefusal(r: ApiFailure, t: Translate, team = false): string | undefined {
  const code = codeOf(r);
  if (code && team && Object.hasOwn(TEAM_REFUSALS, code)) return t(TEAM_REFUSALS[code]!);
  if (code && Object.hasOwn(REFUSALS, code)) return t(REFUSALS[code]!);
  return undefined;
}

/** A refusal said in the reader's words: a named one, else the API's own sentence. */
export function refusalSentence(
  r: ApiFailure,
  t: Translate,
  fallback: string,
  team = false,
): string | null {
  return namedRefusal(r, t, team) ?? failureMessage(r, t, fallback);
}
