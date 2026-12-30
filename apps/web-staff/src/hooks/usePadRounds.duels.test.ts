/**
 * The rounds hook of a series of duels (slice 6, B5): it hands the screen's one plan to `padSeries`
 * and to the memory, and a bout of one duel runs the round buttons.
 *
 * Lyon (red) meets Paris (blue) in Pool A, 3 duels fought all. web-staff has no React test setup:
 * the hook is drawn once on the server renderer, as in `usePadRounds.survivor.test.ts`. Each draw is
 * a fresh screen, as after a reload: nothing remembered, the view rebuilt from the same rows.
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { bestOfPlan, boutPlanOf, type MatchFormatConfig, type SeriesPlan } from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import type { OutboxEntry } from '../offline/db';
import { closedRound, end, hit, start } from '../offline/pad-series.fixtures';
import { BRACKET_BOUT, DUELS, POOL_BOUT, duelsFormat } from '../offline/pad-series.duels.fixtures';
import { changeOccasion } from './fighter-picker-taps';
import { usePadRounds, type PadRounds } from './usePadRounds';
import { TEAM_BOUT } from './who-starts.fixtures';

const POOL_DUEL: MatchInfo = {
  ...TEAM_BOUT,
  status: 'running',
  bestOf: 3,
  phaseType: 'pool',
  matchNumberLabel: 'L1-P1-M2',
};
const POOL_PLAN = boutPlanOf(POOL_BOUT, DUELS);

/** What the tablet holds at one draw. */
interface Held {
  queued?: ExchangeRow[];
  presses?: OutboxEntry[];
}

/** The hook's answer at one draw of a fresh screen, under `DUELS` unless `format` is given. */
function drawn(
  match: MatchInfo,
  plan: SeriesPlan,
  held: Held = {},
  format: MatchFormatConfig = DUELS,
  askWhoStarts: Parameters<typeof usePadRounds>[0]['askWhoStarts'] = () => Promise.resolve(),
): PadRounds {
  let answer: PadRounds | null = null;
  function Probe() {
    answer = usePadRounds({
      askWhoStarts,
      plan,
      match,
      matchFormat: format,
      afterblowMode: 'full',
      scoring: {
        activeExchanges: [],
        activeCorrections: [],
        activePenalties: [],
        pendingExchanges: held.queued ?? [],
        pendingCorrections: [],
        pendingPenalties: [],
        queuedRoundPresses: held.presses ?? [],
      },
      clockState: null,
      held: false,
      syncEngine: null,
      pressed: () => undefined,
      setError: () => undefined,
      readBout: () => undefined,
      t: (key) => key,
    });
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  return answer!;
}

describe('the rounds hook under the duel plan', () => {
  it('runs the round buttons on a bout of one duel; a single fight runs none', () => {
    const one = { bestOf: 1, phaseType: 'single_elim' as const, matchNumberLabel: 'SF1' };
    const plan = boutPlanOf(one, duelsFormat(3, 1));
    const match = { ...POOL_DUEL, ...one };

    expect(drawn(match, plan)).toMatchObject({ isBestOf: true, bestOf: 1, plan });
    expect(drawn(match, bestOfPlan(1)).isBestOf).toBe(false);
  });

  it('hands padSeries the plan it answers: a Pool duel bout at 2–0 of 3 awaits duel 3', () => {
    const match: MatchInfo = {
      ...POOL_DUEL,
      currentRound: 2,
      awaitingRoundAdvance: true,
      roundsJson: [closedRound(1, 5, 0), closedRound(2, 5, 0)],
    };

    const rounds = drawn(match, POOL_PLAN);

    expect(rounds.plan).toBe(POOL_PLAN);
    expect(rounds.series).toMatchObject({ round: 2, awaitingStart: true, decided: null });
    // The summary's count alone (a best-of-3) is decided there.
    expect(drawn(match, bestOfPlan(3)).series.decided).toEqual({ winnerColor: 'red' });
  });

  // 6a's closing review: a plan built without the bout's phase reads the bracket's (a Pool bout
  // would stop at 2–0). The screen builds its one plan from the bout's own phase and label (the
  // summary's `phaseType`, the row's label), hands it here, and the header's chip reads `isBestOf`.
  it('the bout screen builds the plan from the bout’s phase and label, and hands it on', () => {
    const view = readFileSync(join(__dirname, '..', 'components', 'MatchView.tsx'), 'utf8');

    expect(view).toMatch(
      /boutPlanOf\(\s+\{\s+bestOf: match\.bestOf \?\? null,\s+phaseType: match\.phaseType \?\? null,\s+matchNumberLabel: match\.matchNumberLabel,\s+\},\s+matchFormat,\s+\)/,
    );
    expect(view).toMatch(/usePadRounds\(\{\s+askWhoStarts,\s+plan,/);
    expect(view).toContain('roundsRun={isBestOf}');
  });
});

// Review B4, Minor 1: "Start the extra duel" asks with the phase's chain (`chainAllowsLevelEnd`,
// call 31), so "Who fights?" offers "Nobody for either team" only where the server takes it.
describe('"Start the extra duel" of a bracket bout level at 2–2', () => {
  const LEVEL: MatchInfo = {
    ...POOL_DUEL,
    bestOf: 4,
    phaseType: 'single_elim',
    matchNumberLabel: 'SF1',
    currentRound: 4,
    awaitingRoundAdvance: true,
    roundsJson: [
      closedRound(1, 5, 0),
      closedRound(2, 0, 5),
      closedRound(3, 5, 0),
      closedRound(4, 0, 5),
    ],
  };
  const chain = (steps: MatchFormatConfig['levelAtTime']['bracket']): MatchFormatConfig => ({
    ...DUELS,
    levelAtTime: { ...DUELS.levelAtTime, bracket: steps, finals: steps },
  });
  /** What "Start duel 5" asks, under `format`. */
  function askedUnder(format: MatchFormatConfig) {
    const asked: unknown[] = [];
    const ask = (occasion: unknown) => {
      asked.push(occasion);
      return Promise.resolve();
    };
    drawn(LEVEL, boutPlanOf(BRACKET_BOUT, format), {}, format, ask).startNextRound();
    return asked;
  }

  it('a chain that holds a draw: the extra duel may end with nobody', () => {
    expect(askedUnder(chain([{ kind: 'draw' }]))).toEqual([
      { kind: 'duel', duel: 5, rounds: 4, levelEnd: true },
    ]);
  });

  it('sudden death: it may not', () => {
    expect(askedUnder(chain([{ kind: 'sudden_death' }]))).toEqual([
      { kind: 'duel', duel: 5, rounds: 4 },
    ]);
  });
});

// Asked by the "Wrong Fighter" review (B3): after a reload with no network, the duel open on the
// screen is the one the tablet reached, so "Wrong Fighter" names it.
describe('a reload mid-duel with no network', () => {
  /** Duels 1 and 2 won by Lyon on the tablet, "Start duel 3" pressed: the server's row is duel 1. */
  const DUEL_3 = {
    queued: [hit('red', 5, 1), hit('red', 5, 2), hit('blue', 1, 3)],
    presses: [start(2), start(3)],
  };

  it('opens duel 3 again, and "Wrong Fighter" names duel 3', async () => {
    const rounds = drawn(POOL_DUEL, POOL_PLAN, DUEL_3);

    expect(rounds.series).toMatchObject({ round: 3, awaitingStart: false, decided: null });
    expect(rounds.series.closed.map((duel) => [duel.round, duel.winnerColor])).toEqual([
      [1, 'red'],
      [2, 'red'],
    ]);
    const running = { plan: rounds.plan, round: rounds.series.round };
    await expect(changeOccasion(POOL_DUEL, null, 'blue', running)).resolves.toEqual({
      kind: 'wrong',
      corner: 'blue',
      duel: 3,
      rounds: 3,
    });
  });

  it('at the break of duel 2 (its "End round" pressed), stays at the break, not decided', () => {
    const atBreak = {
      queued: [hit('red', 5, 1), hit('red', 2, 2)],
      presses: [start(2), end(2, 2, 0)],
    };

    const rounds = drawn(POOL_DUEL, POOL_PLAN, atBreak);

    expect(rounds.series).toMatchObject({ round: 2, awaitingStart: true, decided: null });
  });
});
