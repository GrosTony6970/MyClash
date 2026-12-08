/**
 * The held-row line at the clock of a series of duels (review B9, minor 1; fixups-for-B10b C): a
 * Start the server held because the duel was over (`round_awaits_advance`) says "duel" where the
 * bout's screen holds its plan (`MatchView` → `heldRowNotice`). A best-of bout keeps "round".
 * `refusalMessage`, `MatchClock` and the piste's inbox have no plan and keep their words.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { en, fr } from '@myclash/i18n';
import { heldRowNotice } from './held-hit';
import { heldReason } from './refusal-copy';

const t = (key: string) => key;
const HELD = {
  kind: 'press' as const,
  rejectedReason: 'in English',
  rejectedCode: 'round_awaits_advance',
};

describe('a Start held because the duel was over', () => {
  it('a best-of bout keeps "round" (the anti-goal), with or without the flag', () => {
    expect(heldReason(HELD, t)).toBe('scoring.rounds.startNextRoundFirst');
    expect(heldReason(HELD, t, false)).toBe('scoring.rounds.startNextRoundFirst');
    expect(heldRowNotice(HELD, t, false)).toBe(
      'scoring.clock.pressHeld scoring.rounds.startNextRoundFirst scoring.clock.pressHeldWaits',
    );
  });

  it('a series of duels says "duel"', () => {
    expect(heldReason(HELD, t, true)).toBe('scoring.rounds.startNextDuelFirst');
    expect(heldRowNotice(HELD, t, true)).toBe(
      'scoring.clock.pressHeld scoring.rounds.startNextDuelFirst scoring.clock.pressHeldWaits',
    );
  });

  it('only that refusal changes: another code of a duel bout keeps its words', () => {
    const locked = { ...HELD, rejectedCode: 'match_locked' };
    expect(heldReason(locked, t, true)).toBe(heldReason(locked, t));
  });

  it('is worded in English and in French', () => {
    expect(en.scoring.rounds.startNextDuelFirst).toBe(
      'This duel is over. Start the next duel first.',
    );
    expect(fr.scoring.rounds.startNextDuelFirst).toBe(
      "Ce duel est terminé. Démarrez d'abord le duel suivant.",
    );
  });

  it('the bout screen hands its plan to the line', () => {
    const view = readFileSync(join(__dirname, '..', 'components', 'MatchView.tsx'), 'utf8');
    expect(view).toContain('heldRowNotice(padClock.heldRows.find(holdsItsBout), t, plan.duels)');
  });
});
