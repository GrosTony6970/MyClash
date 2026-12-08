/**
 * The piste page's bout card shows a team's colour chip beside its name (call 6: name and chip,
 * no logo, on a tight list).
 *
 * Lyon Blades (green) fight Paris Rapiers (purple) next on Piste 2. The scorekeeper's list of
 * bouts shows each team's chip; a Fighters' bout shows none.
 *
 * web-staff has no React test setup: the card is drawn once on the server renderer, with the
 * page's context (router link, words, theme) stood in.
 */
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { accentClassFor } from '@myclash/ui';
import { describe, expect, it, vi } from 'vitest';
import { LiceMatchCard } from '../../app/lices/[liceId]/_components/LiceMatchCard';
import type { LiceMatch } from './lice-match-types';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    className,
  }: {
    href: string;
    children: ReactNode;
    className?: string;
  }) => createElement('a', { href, className }, children),
}));
// The card's words, in English: the duel pill reads "Duel 2 of 3".
vi.mock('@myclash/next-i18n/client', async () => {
  const { createTranslator, getMessages } = await import('@myclash/i18n');
  return { useI18n: () => ({ t: createTranslator(getMessages('en')) }) };
});
vi.mock('../theme/ThemeProvider', () => ({
  useScoringTheme: () => ({ chromeScope: 'light', padScope: 'dark' }),
}));

const BOUT: LiceMatch = {
  id: 'm1',
  status: 'scheduled',
  poolId: 'pool-1',
  scheduledAt: null,
  matchNumberLabel: 'M1',
  roundCode: 'L1-P1-M1',
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Paris Rapiers',
  redColour: 'green',
  blueColour: 'purple',
  redScore: 0,
  blueScore: 0,
  tournamentId: 't1',
  tournamentName: 'Team Longsword',
  weapon: 'longsword',
  phaseType: 'pool',
  scoringConfig: null,
  referees: [],
};

const drawn = (match: LiceMatch) => renderToStaticMarkup(createElement(LiceMatchCard, { match }));

/** `TeamChip`'s own shape: its wrapper, the dot of a colour token, a space, the name. */
const chipBefore = (colour: string, name: string) =>
  new RegExp(
    `<span class="inline-flex"><span aria-hidden="true" class="[^"]*${accentClassFor(colour)}"></span></span> ${name}`,
  );

describe('LiceMatchCard', () => {
  it('shows each team’s colour chip beside its name', () => {
    const card = drawn(BOUT);
    expect(card).toMatch(chipBefore('green', 'Lyon Blades'));
    expect(card).toMatch(chipBefore('purple', 'Paris Rapiers'));
  });

  it('shows no chip on a Fighters’ bout', () => {
    const card = drawn({ ...BOUT, redColour: null, blueColour: null });
    expect(card).not.toContain(accentClassFor('green'));
    expect(card).not.toContain(accentClassFor('purple'));
  });
});

/**
 * The card's board by call 44 (slice 6 plan, B10c): the piste's bout card is a live surface. Lyon
 * leads 1 duel to 0 and fights duel 2 of 3 at 3–2: the running duel's points and the duel pill. A
 * finished duel bout shows its duels won; an individual best-of its score, as today; a list the
 * tablet kept from before 6b (no `duels` key) its scores.
 */
describe('LiceMatchCard board', () => {
  const DUEL_BOUT: LiceMatch = {
    ...BOUT,
    status: 'running',
    redScore: 3,
    blueScore: 2,
    redRoundWins: 1,
    blueRoundWins: 0,
    duels: true,
    currentRound: 2,
    duelCount: 3,
  };

  /** The board's two numbers (`3–2`), and the pill's words. */
  const board = (match: LiceMatch) => {
    const card = drawn(match).replace(/<!-- -->/g, '');
    const score = /(\d+)<span class="text-muted">–<\/span>(\d+)/.exec(card);
    const pill = /data-testid="duel-pill"[^>]*>(.*?)<\/span><\/span>/.exec(card)?.[1] ?? null;
    return {
      score: score ? `${score[1]}–${score[2]}` : null,
      pill: pill === null ? null : pill.replace(/<[^>]+>/g, ''),
    };
  };

  it('a running duel bout: its duel’s points and the pill', () => {
    expect(board(DUEL_BOUT)).toEqual({ score: '3–2', pill: 'Duel 2 of 3 · 1–0' });
  });

  it('a finished duel bout: its duels won, no pill', () => {
    const done = { ...DUEL_BOUT, status: 'completed', redRoundWins: 2, blueRoundWins: 1 };
    expect(board(done)).toEqual({ score: '2–1', pill: null });
  });

  it('an individual best-of keeps its score (the anti-goal)', () => {
    expect(board({ ...DUEL_BOUT, duels: false, duelCount: null })).toEqual({
      score: '3–2',
      pill: null,
    });
  });

  it('a list kept from before 6b (no duels key) shows its scores', () => {
    const { duels: _flag, redRoundWins: _r, blueRoundWins: _b, ...kept } = DUEL_BOUT;
    expect(board({ ...kept, status: 'completed' })).toEqual({ score: '3–2', pill: null });
  });
});
