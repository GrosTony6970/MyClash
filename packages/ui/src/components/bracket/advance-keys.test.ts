import { describe, expect, it } from 'vitest';
import { advanceKeys, cardMoves } from './advance-keys';
import type { BracketSlotData } from './types';

/** A semi-final not fought yet, Ada against Mary. */
const slot = (over: Partial<BracketSlotData> = {}): BracketSlotData => ({
  id: 'sf1',
  round: 1,
  position: 1,
  redFighterName: 'Ada',
  blueFighterName: 'Mary',
  redSideId: 'reg-ada',
  blueSideId: 'reg-mary',
  redScore: 0,
  blueScore: 0,
  winnerSideId: null,
  red: null,
  blue: null,
  status: 'scheduled',
  matchId: 'bout-1',
  ...over,
});
const EMPTY = { redFighterName: null, blueFighterName: null, redSideId: null, blueSideId: null };

describe('advanceKeys', () => {
  it('names each side that holds somebody, and no empty side', () => {
    expect(advanceKeys([slot()])).toEqual(['sf1:red:reg-ada', 'sf1:blue:reg-mary']);
    expect(advanceKeys([slot(EMPTY)])).toEqual([]);
    expect(
      advanceKeys([slot({ ...EMPTY, blueFighterName: 'Mary', blueSideId: 'reg-mary' })]),
    ).toEqual(['sf1:blue:reg-mary']);
  });

  it('gives a replacement another key', () => {
    const replaced = slot({ redFighterName: 'Grace', redSideId: 'reg-grace' });
    expect(advanceKeys([replaced])).toEqual(['sf1:red:reg-grace', 'sf1:blue:reg-mary']);
  });

  it('gives no key to a side whose Fighter is known by id and has no name yet', () => {
    expect(advanceKeys([slot({ redFighterName: null })])).toEqual(['sf1:blue:reg-mary']);
  });

  it('names the winner that the card shows: the recorded one, of a bout that is over', () => {
    const wins = (over: Partial<BracketSlotData>) =>
      advanceKeys([slot(over)]).filter((key) => key.includes(':win:'));
    expect(wins({ status: 'completed', winnerSideId: 'reg-ada' })).toEqual(['sf1:win:red']);
    // A forfeit: the winner is behind on points.
    const forfeit = { redScore: 3, blueScore: 0, winnerSideId: 'reg-mary' };
    expect(wins({ ...forfeit, status: 'completed' })).toEqual(['sf1:win:blue']);
    // A draw, and a bout put back in play.
    expect(wins({ status: 'completed', redScore: 5 })).toEqual([]);
    expect(wins({ status: 'running', winnerSideId: 'reg-ada' })).toEqual([]);
    // A winner with no name yet: the card draws the chip of an empty side.
    const nameless = { redFighterName: null, winnerSideId: 'reg-ada' };
    expect(wins({ ...nameless, status: 'completed' })).toEqual([]);
  });
});

describe('cardMoves', () => {
  it('reads the four movements of one card from the keys of the board', () => {
    const over = slot({ status: 'completed', winnerSideId: 'reg-mary' });
    const still = { slideRed: false, slideBlue: false, stampRed: false, stampBlue: false };
    const moves = (...fresh: string[]) => cardMoves(over, new Set(fresh));
    expect(moves()).toEqual(still);
    expect(moves('sf1:red:reg-ada')).toEqual({ ...still, slideRed: true });
    expect(moves('sf1:blue:reg-mary')).toEqual({ ...still, slideBlue: true });
    expect(moves('sf1:win:red')).toEqual({ ...still, stampRed: true });
    expect(moves('sf1:win:blue')).toEqual({ ...still, stampBlue: true });
    expect(moves('sf2:red:reg-ada', 'sf1:red:reg-grace')).toEqual(still);
    expect(cardMoves(over, new Set(advanceKeys([over])))).toEqual({
      slideRed: true,
      slideBlue: true,
      stampRed: false,
      stampBlue: true,
    });
  });
});
