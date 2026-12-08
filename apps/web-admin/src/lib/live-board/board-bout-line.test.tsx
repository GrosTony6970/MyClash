import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createTranslator, getMessages } from '@myclash/i18n';
import { BoardBoutLine } from './board-bout-line';
import { mkMatch } from './live-board.fixtures';
import type { BoardMatch } from './types';

/**
 * The live board's bout line (the row, its phone card and the wall) by call 44 (slice 6 plan,
 * B10c): Lyon Blades lead Paris Rapiers 1 duel to 0 and fight duel 2 of 3 at 3–2. A running duel
 * bout shows the running duel's points with the duel pill; a finished one its duels won; an
 * individual best-of its score, as today (the anti-goal).
 */
const t = createTranslator(getMessages('en'));

const DUEL_BOUT = mkMatch({
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  redScore: 3,
  blueScore: 2,
  status: 'running',
  redRoundWins: 1,
  blueRoundWins: 0,
  duels: true,
  currentRound: 2,
  duelCount: 3,
});

function line(match: BoardMatch): { text: string; pill: string | null } {
  document.body.innerHTML = renderToStaticMarkup(<BoardBoutLine match={match} t={t} />);
  return {
    text: document.body.textContent ?? '',
    pill: document.querySelector('[data-testid="duel-pill"]')?.textContent ?? null,
  };
}

describe('the live board’s bout line', () => {
  it('a running duel bout: its duel’s points and the pill', () => {
    const { text, pill } = line(DUEL_BOUT);
    expect(text).toContain('Lyon Blades 3–2 ');
    expect(pill).toBe('Duel 2 of 3 · 1–0');
  });

  it('a finished duel bout: its duels won, no pill', () => {
    const done = { ...DUEL_BOUT, status: 'completed', redRoundWins: 2, blueRoundWins: 1 };
    const { text, pill } = line(done);
    expect(text).toContain('Lyon Blades 2–1 ');
    expect(pill).toBeNull();
  });

  it('an individual best-of keeps its score (the anti-goal)', () => {
    const bestOf = { ...DUEL_BOUT, duels: false, duelCount: null, redFighterName: 'Ada' };
    const { text, pill } = line(bestOf);
    expect(text).toContain('Ada 3–2 ');
    expect(pill).toBeNull();
  });
});
