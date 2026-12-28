/**
 * A whole Tournament of two or three pool rounds, simulated (S2 part 2, Task 22; spec "Done when"
 * 3 and 12). Each round's results come from a seeded generator; everything after them is the
 * product's own code: each round's tables (`applyRanking`, `rankWithinPools`), the ranking over the
 * rounds (`rankAcrossRounds`), who goes on (`roundCut`, the API's one reading of `whoGoesOn`), the
 * draw (`drawRound`), the bracket's seats (`lastRoundSeeds`, `seatRankingInTiers`) and the final
 * places (`poolEntriesOf` and `computeFinalRanking`, the one list both final ranking pages, the
 * League, the careers and the statistics read).
 *
 * Round 1's Pools are drawn balanced from the entry order, as a stand-in for Generate Pools: round
 * 1 is not what this simulation tests. A tie at the cut is picked as the organiser would, the
 * first names of each tie; the pick decides, never the alphabet.
 */
import type { RankingRule } from '@myclash/rules';
import {
  applyRanking,
  rankAcrossRounds,
  rankWithinPools,
  type RoundTie,
  type RoundTable,
} from '@myclash/rules/results';
import {
  drawRound,
  mulberry32,
  pairKey,
  computePoolSizes,
  singleElimBracket,
  type BracketSlot,
  type RoundDrawInput,
} from '@myclash/rules/scheduling';
import { computeFinalRanking, type FinalRankingEntry, type RankingSlot } from '@myclash/types';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import type {
  GoOnBy,
  PoolRound,
  PoolTier,
  RankingCard,
  TournamentFormat,
} from '@myclash/types/tournament-format';
import type { RankingAfter } from '../../pool-standings/pool-rounds.service';
import { poolEntriesOf } from '../../tournament-placement/tournament-placement.service';
import { lastRoundSeeds } from '../last-round-seeding';
import { NONE_MOVABLE, seatRankingInTiers } from '../out-entrants';
import { roundCut } from './round-cut';

export interface SimSettings {
  rounds: 2 | 3;
  card: RankingCard;
  by: GoOnBy;
  how: RoundDrawInput['how'];
  /** A bracket of 8 after the last round; without, the last round's places are final. */
  bracket: boolean;
  seed: number;
}

export interface SimRound {
  round: PoolRound;
  /** Its Pools, each its Fighters. */
  pools: string[][];
  /** What its draw was given (`drawRound`). */
  draw: RoundDrawInput;
  /** Who the cut before it sent on (round 1: everyone). */
  wentOn: string[];
  /** Ties at the cut before it, each decided by the pick. */
  ties: RoundTie[];
  repeatedBouts: number;
  /** The ranking over the rounds once it ended. */
  after: RankingAfter;
}

export interface SimTournament {
  rounds: SimRound[];
  final: FinalRankingEntry[];
  /** The bracket's seats, best seed first; empty without a bracket. */
  seats: string[];
}

export const FIGHTERS = Array.from({ length: 40 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  return { entrantId: `f${n}`, name: `Fighter ${n}`, clubId: `club-${i % 8}`, strength: 40 - i };
});
const BY_ID = new Map(FIGHTERS.map((f) => [f.entrantId, f]));

/** Wins, then the indicator, then the hits given: a chain with real ties in it. */
export const CHAIN: RankingRule[] = [
  { key: 'wins', direction: 'desc' },
  { key: 'ind', direction: 'desc' },
  { key: 'given', direction: 'desc' },
];

/** The Fighters per round, and its Pools: 40 in 6, 24 in 4, 12 in 2. */
const PLAN = [
  { fighters: 40, pools: 6 },
  { fighters: 24, pools: 4 },
  { fighters: 12, pools: 2 },
];

export function formatOf(settings: SimSettings): TournamentFormat {
  const cuts = PLAN.slice(1, settings.rounds).map((step) => ({
    goOn: step.fighters,
    by: settings.by,
    tiers: null,
  }));
  return { ...DEFAULT_FORMAT, poolRounds: settings.rounds, cuts, ranking: settings.card };
}

interface Tally {
  wins: number;
  given: number;
  received: number;
}

/** Every bout of a Pool, its winner by strength and chance: 5 hits to 0 to 4. */
function playPool(pool: readonly string[], random: () => number): Map<string, Tally> {
  const tally = new Map(pool.map((id) => [id, { wins: 0, given: 0, received: 0 }]));
  for (let i = 0; i < pool.length; i++) {
    for (let j = i + 1; j < pool.length; j++) {
      const [a, b] = [pool[i]!, pool[j]!];
      const [sa, sb] = [BY_ID.get(a)!.strength, BY_ID.get(b)!.strength];
      const [winner, loser] = random() < sa / (sa + sb) ? [a, b] : [b, a];
      const hits = Math.floor(random() * 5);
      Object.assign(tally.get(winner)!, {
        wins: tally.get(winner)!.wins + 1,
        given: tally.get(winner)!.given + 5,
        received: tally.get(winner)!.received + hits,
      });
      Object.assign(tally.get(loser)!, {
        given: tally.get(loser)!.given + hits,
        received: tally.get(loser)!.received + 5,
      });
    }
  }
  return tally;
}

function rowOf(entrantId: string, tally: Tally): PoolStandingsRow {
  const fighter = BY_ID.get(entrantId)!;
  return {
    rank: 0,
    entrantId,
    displayName: fighter.name,
    club: { id: fighter.clubId, name: fighter.clubId, abbreviation: null },
    status: 'completed',
    stats: { wins: tally.wins, ind: tally.given - tally.received, given: tally.given },
    decidingTiebreak: null,
    kind: 'individual',
    colour: null,
    logoUrl: null,
    outStatus: null,
  };
}

/**
 * One round played: its overall table, and its Pools as "By Pool place" reads them. `tiers`: each
 * Pool's level in a round with levels (S2 part 3), as `pools.tier` holds it; none in any other.
 */
export function playRound(
  round: PoolRound,
  pools: string[][],
  earlier: ReadonlyArray<RoundTable<PoolStandingsRow>>,
  random: () => number,
  tiers: ReadonlyArray<PoolTier> = [],
) {
  const byPool = pools.map((pool, i) => {
    const tally = playPool(pool, random);
    const rows = pool.map((id) => rowOf(id, tally.get(id)!));
    return {
      poolId: `r${round}p${i + 1}`,
      poolName: `Pool ${i + 1}`,
      round,
      ...(tiers[i] ? { tier: tiers[i] } : {}),
      status: 'completed' as const,
      started: true,
      rows: applyRanking(rows, CHAIN) as PoolStandingsRow[],
    };
  });
  const tierOf = new Map(
    byPool.flatMap((pool) => pool.rows.map((row) => [row.entrantId, pool.tier])),
  );
  const table = {
    round,
    started: true,
    rows: applyRanking(
      byPool.flatMap((pool) => pool.rows),
      CHAIN,
    ) as PoolStandingsRow[],
    ...(tiers.length > 0 ? { tierOf: tierOf as Map<string, PoolTier> } : {}),
  };
  return { table, byPool: rankWithinPools(byPool, earlier, CHAIN) };
}

/**
 * Who goes on to `round`: the cut, and the organiser's picks, line by line, each tie given its
 * places from the top (S2 part 3: a later line's tie shows once the line before is picked).
 */
export function cutBefore(after: RankingAfter, format: TournamentFormat, round: PoolRound) {
  const none = new Set<string>();
  const picks: string[][] = [];
  const ties: RoundTie[] = [];
  for (;;) {
    const field = roundCut(after, format, round, none, picks);
    if (field.waiting === null) return { goOn: field, ties };
    ties.push(...field.waiting.ties);
    while (picks.length < field.waiting.part) picks.push([]);
    picks.push(field.waiting.ties.flatMap((tie) => tie.entrantIds.slice(0, tie.places)));
  }
}

/** The pairs that met in the rounds so far. */
export function metIn(rounds: readonly SimRound[]): Set<string> {
  const met = new Set<string>();
  for (const pool of rounds.flatMap((r) => r.pools)) {
    for (let i = 0; i < pool.length; i++) {
      for (let j = i + 1; j < pool.length; j++) met.add(pairKey(pool[i]!, pool[j]!));
    }
  }
  return met;
}

export function simulateTournament(settings: SimSettings): SimTournament {
  const format = formatOf(settings);
  const random = mulberry32(settings.seed);
  const phases = PLAN.slice(0, settings.rounds).map((_, i) => ({
    id: `phase-${i + 1}`,
    round: (i + 1) as PoolRound,
    drawnAt: i === 0 ? null : '2026-12-15T10:00:00Z',
    config: {},
  }));
  const rounds: SimRound[] = [];
  const tables: Array<RoundTable<PoolStandingsRow>> = [];
  let wentOn = FIGHTERS.map((f) => f.entrantId);
  let ties: RoundTie[] = [];
  for (let r = 1; r <= settings.rounds; r++) {
    const round = r as PoolRound;
    const draw: RoundDrawInput = {
      entrants: wentOn.map((id) => ({ entrantId: id, clubId: BY_ID.get(id)!.clubId })),
      sizes: computePoolSizes(wentOn.length, PLAN[r - 1]!.pools),
      how: r === 1 ? 'balanced' : settings.how,
      met: r === 1 ? null : metIn(rounds),
      keepClubsApart: true,
      seed: settings.seed + r,
    };
    const { pools, repeatedBouts } = drawRound(draw);
    const played = playRound(round, pools, [...tables], random);
    tables.push(played.table);
    const rows = rankAcrossRounds(tables, settings.card, CHAIN);
    // No levels here (Task 16 adds them): one table is the ranking itself.
    const after = {
      format,
      phases,
      round,
      rows,
      commonRows: rows,
      byPool: played.byPool,
      roundOver: true,
    };
    rounds.push({ round, pools, draw, wentOn, ties, repeatedBouts, after });
    if (r < settings.rounds) {
      const cut = cutBefore(after, format, (r + 1) as PoolRound);
      wentOn = cut.goOn.upper;
      ties = cut.ties;
    }
  }
  const last = rounds.at(-1)!.after;
  return settings.bracket ? withBracket(last, rounds, random) : withoutBracket(last, rounds);
}

/** No bracket: the last round's places are final, as `getFinalRanking` gives them. */
export function withoutBracket(after: RankingAfter, rounds: SimRound[]): SimTournament {
  const final = poolEntriesOf(after).map(({ poolRank: _rank, ...side }, i) => ({
    ...side,
    place: i + 1,
    resultKind: 'pool' as const,
  }));
  return { rounds, final: final as FinalRankingEntry[], seats: [] };
}

/** A bracket of 8 from the last round, played out, then the final places of everyone. */
export function withBracket(
  after: RankingAfter,
  rounds: SimRound[],
  random: () => number,
): SimTournament {
  // The bracket's first round reads seeds 1 to 8 (`buildR1SeedingPlan`): the rest take no seat.
  const seats = seatRankingInTiers(lastRoundSeeds(after, 8), NONE_MOVABLE, 8).filter(
    (row) => row.rank <= 8,
  );
  const bySeed = new Map(seats.map((row) => [row.rank, row.entrantId]));
  const results: Results = new Map();
  // Ordered by round: a bout's sources are always played before it.
  const slots = singleElimBracket(8).slots.map((slot) => playSlot(slot, bySeed, results, random));
  const final = computeFinalRanking(slots, poolEntriesOf(after), null, {
    phaseType: 'single_elim',
  });
  return { rounds, final, seats: seats.map((row) => row.entrantId) };
}

type Results = Map<string, { winner: string; loser: string }>;

/** One bracket bout, its sides read from its sources, its winner by strength and chance. */
function playSlot(
  slot: BracketSlot,
  bySeed: ReadonlyMap<number, string>,
  results: Results,
  random: () => number,
): RankingSlot {
  const red = sideFrom(slot.homeSeed, slot.homeSource, bySeed, results);
  const blue = sideFrom(slot.awaySeed, slot.awaySource, bySeed, results);
  const [sr, sb] = [BY_ID.get(red)!.strength, BY_ID.get(blue)!.strength];
  const winner = random() < sr / (sr + sb) ? red : blue;
  const id = `R${slot.round}P${slot.position}`;
  results.set(id, { winner, loser: winner === red ? blue : red });
  return {
    id,
    round: slot.round,
    position: slot.position,
    status: 'completed',
    redSideId: red,
    blueSideId: blue,
    winnerSideId: winner,
    red: sideWire(red),
    blue: sideWire(blue),
    redScore: winner === red ? 5 : 3,
    blueScore: winner === blue ? 5 : 3,
  };
}

/** A side of a bracket bout: a seed, or the winner or loser of the bout its source names. */
function sideFrom(
  seed: number | null,
  source: string,
  bySeed: ReadonlyMap<number, string>,
  results: Results,
): string {
  if (seed !== null) return bySeed.get(seed)!;
  const from = /^(winner|loser) of (R\d+P\d+)$/.exec(source);
  const played = from ? results.get(from[2]!) : undefined;
  if (!from || !played) throw new Error(`A bracket source the simulation cannot read: ${source}`);
  return from[1] === 'winner' ? played.winner : played.loser;
}

function sideWire(entrantId: string): RankingSlot['red'] {
  return {
    sideId: entrantId,
    kind: 'individual',
    registrationId: entrantId,
    teamId: null,
    name: BY_ID.get(entrantId)!.name,
    clubAbbrev: null,
    colour: null,
  };
}
