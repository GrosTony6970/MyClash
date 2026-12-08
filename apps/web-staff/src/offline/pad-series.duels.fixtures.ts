/**
 * A series of duels, as the pad reads it (slice 6): Lyon (red) meets Paris (blue), each duel one
 * round, first to 5 (`FORMAT`). The pad's plan is the one `MatchView` builds: `boutPlanOf` of the
 * bout's own phase, label and count, and its copy of the format.
 */
import { boutPlanOf, type MatchFormatConfig, type PhaseType } from '@myclash/types';
import type { OutboxEntry } from './db';
import type { PadSeriesArgs } from './pad-series';
import { FORMAT, bout, hit, start } from './pad-series.fixtures';

/** Duels per phase: the Pools fight every one, the bracket and the finals stop when decided. */
export const duelsFormat = (pool: number, bracket: number): MatchFormatConfig => ({
  ...FORMAT,
  teamDuels: {
    pool: { count: pool, fightAll: true },
    bracket: { count: bracket, fightAll: false },
    finals: { count: bracket, fightAll: false },
  },
});

/** 3 duels in a Pool, 4 in the bracket. */
export const DUELS = duelsFormat(3, 4);

/** A bout as its summary names it: `bestOf` is the duel count the summary sends. */
export interface DuelBout {
  bestOf: number | null;
  phaseType: PhaseType | null;
  matchNumberLabel: string | null;
}

export const POOL_BOUT: DuelBout = { bestOf: 3, phaseType: 'pool', matchNumberLabel: 'L1-P1-M2' };
export const BRACKET_BOUT: DuelBout = {
  bestOf: 4,
  phaseType: 'single_elim',
  matchNumberLabel: 'SF1',
};

/** The pad's args of a duel bout: its own plan, phase, label and copy of the format. */
export const duelBout = (
  of: DuelBout,
  format: MatchFormatConfig,
  over: Partial<PadSeriesArgs> = {},
): PadSeriesArgs =>
  bout({
    plan: boutPlanOf(of, format),
    phaseType: of.phaseType ?? undefined,
    matchNumberLabel: of.matchNumberLabel,
    matchFormat: format,
    ...over,
  });

/**
 * What the tablet holds after these duels, fought with no network from duel 1: each won 5–0 by
 * its colour (a hit at the cap closes it), and "Start duel N" for each after the first.
 */
export function wonOnTablet(winners: ReadonlyArray<'red' | 'blue'>): {
  queued: PadSeriesArgs['queued'];
  roundPresses: OutboxEntry[];
} {
  return {
    queued: winners.map((winner, at) => hit(winner, 5, at + 1)),
    roundPresses: winners.slice(1).map((_, at) => start(at + 2)),
  };
}
