/**
 * A whole Tournament with levels, simulated (S2 part 3, Task 16). The same product code as
 * `pool-rounds-simulation.harness.ts`, with Upper and Lower Pools: each round's tables carry each
 * Fighter's level (`tierOf`, as `pools.tier` gives it), the ranking over the rounds reads it, who
 * goes on is `roundCut` over `stepField`, each level is drawn apart (`drawRound`, as `drawTier`),
 * and the bracket seats by the way back (`lastRoundSeeds`).
 *
 * 40 Fighters in 6 Pools; round 2: 16 Upper in 2 Pools, 16 Lower in 2; round 3: 8 Upper in 2, 8
 * Lower in 2. Each cut has levels, with the same way back.
 */
import { rankAcrossRounds, type RoundTable, type RoundTie } from '@myclash/rules/results';
import {
  drawRound,
  mulberry32,
  computePoolSizes,
  type RoundDrawInput,
} from '@myclash/rules/scheduling';
import type { PoolStandingsRow } from '@myclash/types/pool-standings';
import { DEFAULT_FORMAT } from '@myclash/types/tournament-format';
import type {
  PoolRound,
  PoolTier,
  RankingCard,
  TournamentFormat,
  WayBack,
} from '@myclash/types/tournament-format';
import {
  CHAIN,
  FIGHTERS,
  cutBefore,
  metIn,
  playRound,
  withBracket,
  withoutBracket,
  type SimRound,
  type SimTournament,
} from './pool-rounds-simulation.harness';

export interface TierSettings {
  rounds: 2 | 3;
  back: WayBack;
  card: RankingCard;
  /** A bracket of 8 after the last round; without, the last round's places are final. */
  bracket: boolean;
  seed: number;
}

/** A round of the simulation, with who went into each level. */
export interface TierRound extends SimRound {
  levels: Record<PoolTier, string[]>;
}

export interface TierTournament extends SimTournament {
  rounds: TierRound[];
}

/** Round 1, then each later round's levels: Fighters and Pools. */
const PLAN = [
  { upper: 40, upperPools: 6, lower: 0, lowerPools: 0 },
  { upper: 16, upperPools: 2, lower: 16, lowerPools: 2 },
  { upper: 8, upperPools: 2, lower: 8, lowerPools: 2 },
];

const CLUB = new Map(FIGHTERS.map((f) => [f.entrantId, f.clubId]));

export function tierFormatOf(settings: TierSettings): TournamentFormat {
  const cuts = PLAN.slice(1, settings.rounds).map((step) => ({
    goOn: step.upper,
    by: 'overall' as const,
    tiers: { lower: step.lower, back: settings.back },
  }));
  return { ...DEFAULT_FORMAT, poolRounds: settings.rounds, cuts, ranking: settings.card };
}

/** One level of a round drawn, as `drawTier` draws it: its own Fighters, its own sizes. */
function drawLevel(ids: string[], pools: number, met: Set<string> | null, seed: number) {
  if (ids.length === 0) return { pools: [], repeatedBouts: 0, draw: null };
  const draw: RoundDrawInput = {
    entrants: ids.map((id) => ({ entrantId: id, clubId: CLUB.get(id)! })),
    sizes: computePoolSizes(ids.length, pools),
    how: 'balanced',
    met,
    keepClubsApart: true,
    seed,
  };
  return { ...drawRound(draw), draw };
}

export function simulateTiers(settings: TierSettings): TierTournament {
  const format = tierFormatOf(settings);
  const random = mulberry32(settings.seed);
  const phases = PLAN.slice(0, settings.rounds).map((_, i) => ({
    id: `phase-${i + 1}`,
    round: (i + 1) as PoolRound,
    drawnAt: i === 0 ? null : '2026-12-16T10:00:00Z',
    config: {},
  }));
  const rounds: TierRound[] = [];
  const tables: Array<RoundTable<PoolStandingsRow>> = [];
  let levels: Record<PoolTier, string[]> = { upper: FIGHTERS.map((f) => f.entrantId), lower: [] };
  let ties: RoundTie[] = [];
  for (let r = 1; r <= settings.rounds; r++) {
    const round = r as PoolRound;
    const step = PLAN[r - 1]!;
    const met = r === 1 ? null : metIn(rounds);
    const upper = drawLevel(levels.upper, step.upperPools, met, settings.seed + r);
    const lower = drawLevel(levels.lower, step.lowerPools, met, settings.seed + 10 + r);
    const pools = [...upper.pools, ...lower.pools];
    const tiers: PoolTier[] =
      r === 1
        ? []
        : [...upper.pools.map(() => 'upper' as const), ...lower.pools.map(() => 'lower' as const)];
    const played = playRound(round, pools, [...tables], random, tiers);
    tables.push(played.table);
    const after = {
      format,
      phases,
      round,
      rows: rankAcrossRounds(tables, settings.card, CHAIN),
      commonRows: rankAcrossRounds(tables, settings.card, CHAIN, { tiers: false }),
      byPool: played.byPool,
      roundOver: true,
    };
    const wentOn = [...levels.upper, ...levels.lower];
    const repeatedBouts = upper.repeatedBouts + lower.repeatedBouts;
    rounds.push({ round, pools, draw: upper.draw!, wentOn, ties, repeatedBouts, after, levels });
    if (r < settings.rounds) {
      const cut = cutBefore(after, format, (r + 1) as PoolRound);
      levels = { upper: cut.goOn.upper, lower: cut.goOn.lower };
      ties = cut.ties;
    }
  }
  const last = rounds.at(-1)!.after;
  const sim = settings.bracket ? withBracket(last, rounds, random) : withoutBracket(last, rounds);
  return { ...sim, rounds };
}
