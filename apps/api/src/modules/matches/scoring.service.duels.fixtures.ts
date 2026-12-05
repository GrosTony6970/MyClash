import { vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { hit, phase, setup } from './scoring.service.corrections.fixtures';
import { teamBout } from './scoring.service.survivor.fixtures';

/**
 * A team bout fought as a series of duels (slice 6, rulings 1238-1241), on the server, for
 * `scoring.service.duels.test.ts` and `duel-lost.test.ts`.
 *
 * Paris (red) meets Lyon (blue). The bout's copy of its rules holds the duels: in a Pool every
 * duel is fought, in the bracket the series stops when decided, and a level bracket series fights
 * one extra duel. No best-of is set, so before the plan each of these bouts was a single fight.
 */

type Phase = { count: number; fightAll: boolean };

/** The bout's copy of its rules: first to 7, 90 s a duel, the duels of each phase. */
export const duelRules = (
  duels: { pool?: Phase; bracket?: Phase; finals?: Phase },
  bracketLevel: Array<{ kind: string }> = [{ kind: 'sudden_death' }],
  format: Record<string, unknown> = {},
) => ({
  ruleset_code: 'TF_v1',
  ruleset_version: '1.1.0',
  ruleset_config: {
    matchFormat: {
      pointCap: 7,
      timeLimitsSeconds: { pool: 90, bracket: 90, finals: 90 },
      levelAtTime: { pool: [{ kind: 'draw' }], bracket: bracketLevel, finals: bracketLevel },
      teamDuels: {
        pool: duels.pool ?? { count: 3, fightAll: true },
        bracket: duels.bracket ?? { count: 3, fightAll: false },
        finals: duels.finals ?? { count: 3, fightAll: false },
      },
      ...format,
    },
  },
  scoring_config_json: {},
});

export type Duel = {
  round: number;
  redScore: number;
  blueScore: number;
  winnerColor: 'red' | 'blue' | null;
  endReason: string;
};

/** A duel closed on time, 1–0 to its winner (0–0 drawn), as `rounds_json` holds it. */
export const duel = (
  round: number,
  winner: 'red' | 'blue' | null,
  endReason = 'time_limit',
): Duel => ({
  round,
  redScore: winner === 'red' ? 1 : 0,
  blueScore: winner === 'blue' ? 1 : 0,
  winnerColor: winner,
  endReason,
});

/** A hit of duel `round`. */
export const inDuel = (round: number, row: ReturnType<typeof hit>) => ({
  ...row,
  round_number: round,
});

/** The sheet of the closed duels: one hit of 1 for each duel's winner. */
export const closedHits = (closed: Duel[]) =>
  closed
    .filter((d) => d.winnerColor !== null)
    .map((d, i) => inDuel(d.round, hit(i + 1, d.winnerColor as 'red' | 'blue', 1)));

/** The sheet of the closed duels, then the open duel won 7–0 by `winner`. */
export function sheetOf(closed: Duel[], winner: 'red' | 'blue') {
  const before = closedHits(closed);
  const open = [3, 3, 1].map((value, i) =>
    inDuel(closed.length + 1, hit(before.length + i + 1, winner, value)),
  );
  return [...before, ...open];
}

/** A team bout in its duel `closed.length + 1`, the duels before it and its sheet as given. */
export function duelBout(
  rules: ReturnType<typeof duelRules> | Record<string, unknown>,
  type: 'pool' | 'single_elim',
  closed: Duel[],
  sheet: Array<Record<string, unknown>>,
  over: Record<string, unknown> = {},
) {
  return setup(
    teamBout({
      phases: phase(type),
      match_number_label: type === 'pool' ? 'L1-P1-M01' : 'SF1',
      match_rules: rules,
      current_round: closed.length + 1,
      rounds_json: closed,
      red_round_wins: closed.filter((d) => d.winnerColor === 'red').length,
      blue_round_wins: closed.filter((d) => d.winnerColor === 'blue').length,
      ...over,
    }),
    sheet,
  );
}

/**
 * "End round" writes its line to the bout's log, a table `setup`'s double does not hold. `log` is
 * that log's double: its writes are the lines.
 */
export function withRoundLog<T extends ReturnType<typeof duelBout>>(t: T): T & { log: Log } {
  const log = mockSupabase({ match_events: { rows: [] } });
  const bout = t.db.service.from;
  t.db.service.from = vi.fn((table: string) =>
    table === 'match_events' ? log.from(table) : bout(table),
  ) as never;
  return Object.assign(t, { log });
}

type Log = ReturnType<typeof mockSupabase>;
