// @vitest-environment jsdom
/**
 * The break between two duels (slice 6, B7), drawn in jsdom with the words stood in (a key and its
 * values). Lyon (red) meets Paris (blue). The break names the duel and its winner, or says it was
 * drawn, and its button starts the next duel or the extra duel. It names no next pair (call 34):
 * "Who fights?" shows it one tap later.
 *
 * First the anti-goal: a best-of-3 bout keeps "Round 1 complete" and "Start round 2".
 */
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { bestOfPlan, type SeriesPlan } from '@myclash/types';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoundBreakDialog } from './MatchPauseDialogs';

vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({
    t: (key: string, values?: Record<string, string>) =>
      values ? `${key}(${Object.values(values).join(',')})` : key,
  }),
}));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root;
beforeEach(() => {
  const host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.replaceChildren();
});

/** 3 duels in a Pool, every one fought. */
const POOL: SeriesPlan = { rounds: 3, fightAll: true, extra: false, duels: true };
/** 4 duels in the bracket, stopped when decided, an extra duel when level. */
const BRACKET: SeriesPlan = { rounds: 4, fightAll: false, extra: true, duels: true };
const LYON = { name: 'Lyon', hex: '#c00' };

/** The break after `round`, won by `winner` (null: drawn), at `red`–`blue` in rounds won. */
function drawBreak(plan: SeriesPlan, round: number, winner: typeof LYON | null, wins = [1, 0]) {
  act(() =>
    root.render(
      createElement(RoundBreakDialog, {
        open: true,
        plan,
        round,
        winner,
        redScore: 5,
        blueScore: winner ? 0 : 5,
        redRoundWins: wins[0]!,
        blueRoundWins: wins[1]!,
        redColor: '#c00',
        blueColor: '#00c',
        unconfirmed: false,
        error: null,
        undo: {
          busy: false,
          error: null,
          notice: null,
          took: null,
          tookIsNews: false,
          undo: () => undefined,
        },
        undone: null,
        protests: {
          redName: 'Lyon',
          blueName: 'Paris',
          count: () => 0,
          limit: null,
          live: true,
          onTap: () => undefined,
        },
        onStart: () => undefined,
      }),
    ),
  );
}

const dialog = () => document.querySelector('[role="dialog"]');
const text = () => dialog()?.textContent ?? '';
const startButton = () => document.querySelector('[data-testid="start-next-round"]');

describe('the break of a best-of bout (the anti-goal)', () => {
  it('reads "Round 1 complete" and "Start round 2"', () => {
    drawBreak(bestOfPlan(3), 1, LYON);

    expect(text()).toContain('scoring.rounds.roundComplete(1)');
    expect(text()).toContain('scoring.rounds.seriesTally');
    expect(startButton()?.textContent).toBe('scoring.rounds.startRound(2) →');
    expect(text()).not.toMatch(/duel/i);
  });

  it('names the round’s winner on its trophy line', () => {
    drawBreak(bestOfPlan(3), 1, LYON);

    expect(text()).toContain('🏆Lyon');
  });
});

describe('the break between two duels', () => {
  it('reads "Duel 1: Lyon" and "Start duel 2"', () => {
    drawBreak(POOL, 1, LYON);

    expect(text()).toContain('scoring.rounds.duelComplete(1,Lyon)');
    expect(text()).toContain('scoring.rounds.duelsTally');
    expect(startButton()?.textContent).toBe('scoring.rounds.startDuel(2) →');
    expect(text()).not.toContain('scoring.rounds.round');
  });

  it('names the team once, in its title: no trophy line under it (B7 review)', () => {
    drawBreak(POOL, 1, LYON);

    expect(text()).toContain('scoring.rounds.duelComplete(1,Lyon)');
    expect(text()).not.toContain('🏆');
  });

  it('a bracket level at 2–2 of 4: "Start the extra duel"', () => {
    drawBreak(BRACKET, 4, { name: 'Paris', hex: '#00c' }, [2, 2]);

    expect(text()).toContain('scoring.rounds.duelComplete(4,Paris)');
    expect(startButton()?.textContent).toBe('scoring.rounds.startExtraDuel →');
  });

  it('the last regular duel of a bracket not yet level: "Start duel 4"', () => {
    drawBreak(BRACKET, 3, LYON, [2, 1]);

    expect(startButton()?.textContent).toBe('scoring.rounds.startDuel(4) →');
  });

  it('a drawn duel: "Duel 2: drawn"', () => {
    drawBreak(POOL, 2, null, [1, 0]);

    expect(text()).toContain('scoring.rounds.duelDrawn(2)');
    expect(startButton()?.textContent).toBe('scoring.rounds.startDuel(3) →');
  });
});
