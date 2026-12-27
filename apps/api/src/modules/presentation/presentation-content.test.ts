import type { HeadToHead } from '@myclash/types/head-to-head';
import { describe, expect, it } from 'vitest';
import {
  boutsWonIn,
  medalsOf,
  metOf,
  numbersThatExist,
  type TournamentBout,
  winRateOf,
} from './presentation-content';

/** The numbers of a presented side, and which of them exist (rulings 1826, 1833, 1834). */

const ANNA = 'reg-anna';
const CHLOE = 'reg-chloe';

/** A bout Anna won as red, started and completed. Pools or bracket: the row does not say. */
const bout = (over: Partial<TournamentBout> = {}): TournamentBout => ({
  status: 'completed',
  started_at: '2026-12-27T09:00:00Z',
  end_reason: null,
  red_registration_id: ANNA,
  blue_registration_id: CHLOE,
  red_team_id: null,
  blue_team_id: null,
  winner_registration_id: ANNA,
  winner_team_id: null,
  ...over,
});
const LOST = { winner_registration_id: CHLOE };

describe('boutsWonIn: the bouts won of the bouts fought, in this Tournament', () => {
  it('counts a win on either side', () => {
    const asBlue = { red_registration_id: CHLOE, blue_registration_id: ANNA };
    expect(boutsWonIn([bout(), bout(asBlue), bout(LOST)], ANNA)).toEqual({ won: 2, fought: 3 });
    expect(boutsWonIn([bout(), bout(asBlue), bout(LOST)], CHLOE)).toEqual({ won: 1, fought: 3 });
  });

  it.each<[string, Partial<TournamentBout>]>([
    ['a draw', { winner_registration_id: null }],
    ['a loss for both', { winner_registration_id: null, end_reason: 'max_doubles' }],
  ])('%s is fought, and won by nobody', (_name, over) => {
    expect(boutsWonIn([bout(over)], ANNA)).toEqual({ won: 0, fought: 1 });
    expect(boutsWonIn([bout(over)], CHLOE)).toEqual({ won: 0, fought: 1 });
  });

  it.each(['forfeit', 'black_card'])('a %s with no Start was not fought', (end_reason) => {
    expect(boutsWonIn([bout(), bout({ end_reason, started_at: null })], ANNA)).toEqual({
      won: 1,
      fought: 1,
    });
  });

  it('a forfeit after the Start was, and so was a result typed from paper', () => {
    const given = bout({ end_reason: 'forfeit' });
    const typed = bout({ started_at: null });
    const corrected = bout({ started_at: null, end_reason: 'override' });
    expect(boutsWonIn([given, typed, corrected], ANNA)).toEqual({ won: 3, fought: 3 });
  });

  it('a bout that is not completed is not counted', () => {
    const rows = ['scheduled', 'running', 'paused', 'voided'].map((status) => bout({ status }));
    expect(boutsWonIn(rows, ANNA)).toBeUndefined();
  });

  it('does not exist with nothing fought, nor for a side of no bout', () => {
    expect(boutsWonIn([], ANNA)).toBeUndefined();
    expect(boutsWonIn([bout()], 'reg-bruno')).toBeUndefined();
  });

  it('counts a team by its own key', () => {
    const teams = bout({
      red_registration_id: null,
      blue_registration_id: null,
      red_team_id: 'team-lyon',
      blue_team_id: 'team-dijon',
      winner_registration_id: null,
      winner_team_id: 'team-dijon',
    });
    expect(boutsWonIn([teams], 'team-dijon')).toEqual({ won: 1, fought: 1 });
    expect(boutsWonIn([teams], 'team-lyon')).toEqual({ won: 0, fought: 1 });
  });
});

describe('winRateOf: a whole percent, from 10 counted bouts', () => {
  it.each([
    [9, 9, undefined],
    [10, 7, 70],
    [11, 3, 27],
    [10, 0, 0],
    [0, 0, undefined],
  ])('%i bouts, %i won: %s', (matches, wins, rate) =>
    expect(winRateOf({ matches, wins })).toBe(rate),
  );
});

describe('metOf: how often the two met', () => {
  const met = (over: object): HeadToHead => ({
    shown: true,
    nameA: 'Anna Verdier',
    nameB: 'Chloé Marchand',
    count: { meetings: 3, winsA: 2, winsB: 1, draws: 0, doubleLosses: 0, ...over },
    lines: [],
  });

  it('is red’s wins, blue’s wins and the times, in numbers alone', () => {
    expect(metOf(met({}))).toEqual({ red: 2, blue: 1, times: 3 });
  });

  it('counts a draw and a loss for both in the times, and on neither side', () => {
    const answer = met({ meetings: 5, winsA: 2, winsB: 1, draws: 1, doubleLosses: 1 });
    expect(metOf(answer)).toEqual({ red: 2, blue: 1, times: 5 });
  });

  it.each<[string, HeadToHead | undefined]>([
    ['nothing to show', { shown: false }],
    ['two who never met', met({ meetings: 0, winsA: 0, winsB: 0 })],
    ['a read that failed', undefined],
  ])('is null for %s', (_name, answer) => expect(metOf(answer)).toBeNull());
});

describe('numbersThatExist', () => {
  const ALL = { boutsWon: { won: 7, fought: 8 }, hemaRank: 112, medals: 5, winRate: 68 };

  it('keeps the numbers there are', () => expect(numbersThatExist(ALL)).toEqual(ALL));

  it.each<[string, object, string]>([
    ['no medal', { medals: 0 }, 'medals'],
    ['medals not read', { medals: undefined }, 'medals'],
    ['a rating with no rank', { hemaRank: null }, 'hemaRank'],
    ['no rating', { hemaRank: undefined }, 'hemaRank'],
    ['too few bouts', { winRate: undefined }, 'winRate'],
    ['nothing fought', { boutsWon: undefined }, 'boutsWon'],
  ])('%s: the key is not there, not even empty', (_name, over, key) => {
    const kept = Object.keys(ALL).filter((one) => one !== key);
    expect(Object.keys(numbersThatExist({ ...ALL, ...over }))).toEqual(kept);
  });

  it('keeps a win rate of 0 and no win of three bouts: they are numbers', () => {
    const none = { ...ALL, winRate: 0, boutsWon: { won: 0, fought: 3 } };
    expect(numbersThatExist(none)).toEqual(none);
  });
});

describe('medalsOf', () => {
  it('is the three metals together', () =>
    expect(medalsOf({ gold: 1, silver: 2, bronze: 4 })).toBe(7));
});
