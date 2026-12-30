import { describe, expect, it } from 'vitest';
import type { BoutScorers, TeamScorers } from '@myclash/types/public-team';
import { mapMatchRow } from './match-row';
import {
  endedOnTheForfeitsBoard,
  liveSheet,
  type LiveSheet,
  scorersBoard,
} from './who-scored-read';

/**
 * When the bout page reads "who scored" again (`scorersBoard`), and when it says the board is the
 * forfeit's (`endedOnTheForfeitsBoard`, ruling 1302). Drawn by `who-scored.test.tsx`.
 */
const team = (scored: number, cards: number): TeamScorers => ({
  rows: [
    {
      name: 'Anna Martin',
      position: 1,
      removed: false,
      fighterSlug: null,
      byRound: [{ round: 1, scored, taken: 0 }],
      scored,
      taken: 0,
    },
  ],
  fromCards: [{ round: 1, points: cards }],
  fromCorrections: [],
  top: null,
});

/** Lyon's hits gave 14 and a card 1; Paris's hits gave 12. */
const answer = (red: number, blue: number, zeroed = false): BoutScorers => ({
  rounds: [{ round: 1, red, blue, zeroed }],
  roundsWon: { red: 0, blue: 0 },
  red: team(14, 1),
  blue: team(12, 0),
  duels: null,
});

describe('the board`s key (closing review 2, M1)', () => {
  const zeroed = mapMatchRow({
    id: 'm-1',
    status: 'completed',
    red_score: 0,
    blue_score: 0,
    red_team_id: 'team-lyon',
    blue_team_id: 'team-paris',
    end_reason: 'max_doubles',
  });

  const board = (live: Partial<LiveSheet>) =>
    scorersBoard(zeroed, { exchanges: 9, cards: 0, corrections: 0, ...live });

  it('moves when a void inside a round the doubles limit wiped leaves it 0-0', () => {
    expect(board({ exchanges: 8 })).not.toBe(board({ exchanges: 9 }));
  });

  it('moves when a card, or a score correction, is voided', () => {
    expect(board({ cards: 1 })).not.toBe(board({}));
    expect(board({ corrections: 1 })).not.toBe(board({}));
  });

  it('counts the live Exchanges, cards and score corrections only', () => {
    const [live, voided] = [{ voided: false }, { voided: true }];
    expect(liveSheet([live, voided, live], [voided], [live, voided])).toEqual({
      exchanges: 2,
      cards: 0,
      corrections: 1,
    });
  });
});

describe('the forfeit`s line (ruling 1302)', () => {
  it.each(['forfeit', 'black_card'])('%s with a board that is not the hits`: the line', (why) => {
    expect(endedOnTheForfeitsBoard(why, answer(10, 0))).toBe(true);
  });

  it('a forfeit whose board kept the hits` score (`keep_current`): no line', () => {
    expect(endedOnTheForfeitsBoard('forfeit', answer(15, 12))).toBe(false);
  });

  it('a board a score correction moved is still the bout`s own: no line', () => {
    const corrected = answer(17, 12);
    corrected.red!.fromCorrections = [{ round: 1, points: 2 }];
    expect(endedOnTheForfeitsBoard('forfeit', corrected)).toBe(false);
  });

  it('a board that is not the hits` for another reason (a corrected result): no line', () => {
    expect(endedOnTheForfeitsBoard('override', answer(10, 0))).toBe(false);
    expect(endedOnTheForfeitsBoard(null, answer(10, 0))).toBe(false);
  });

  it('a round the doubles limit wiped: its 0-0 is no forfeit board', () => {
    expect(endedOnTheForfeitsBoard('black_card', answer(0, 0, true))).toBe(false);
  });

  it('a team with no table is not compared', () => {
    expect(endedOnTheForfeitsBoard('forfeit', { ...answer(15, 0), blue: null })).toBe(false);
  });
});
