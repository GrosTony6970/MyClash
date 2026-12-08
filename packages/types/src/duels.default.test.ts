import { describe, expect, it } from 'vitest';
import { duelDefaultOf, duelNumberOf, foughtIn } from './duels';
import { holderOf, type BoutTeam, type OnPisteRow, type TeamOrder } from './lineups';

/**
 * Who duel N pre-chooses for a team (slice 6 plan, calls 28 and 29; rulings 1239, 1242, 1243,
 * 1308). Each case is one where the old rule, seat N's holder (`holderOf`), answers otherwise.
 * Lyon: Anna 1, Ben 2, Chloé 3, David a Reserve. Paris: Xavier 1, Yann 2, Zoé 3. Nantes: Emma 1,
 * Farid 2, seat 3 empty. Lille: 3 seats, no names.
 */

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const NANTES = 'team-nantes';
const LILLE = 'team-lille';

const member = (name: string, position: number | null) => ({
  teamSlotId: `slot-${name}`,
  position,
  name,
});

const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [member('anna', 1), member('ben', 2), member('chloe', 3), member('david', null)],
};
const PARIS_TEAM: BoutTeam = {
  size: 3,
  members: [member('xavier', 1), member('yann', 2), member('zoe', 3)],
};
const NANTES_TEAM: BoutTeam = { size: 3, members: [member('emma', 1), member('farid', 2)] };

const BASE = Date.parse('2026-12-08T10:00:00.000Z');
let turn = 0;
/** A pick for `duel`: `name` null is a number with no member (Lille). */
const pick = (teamId: string, duel: number | null, position: number, name: string | null) =>
  ({
    teamId,
    turn: ++turn,
    position,
    teamSlotId: name === null ? null : `slot-${name}`,
    name,
    removed: false,
    occurredAt: new Date(BASE + turn * 1000).toISOString(),
    voided: false,
    duel,
  }) satisfies OnPisteRow;

const orderOfPlaces = (teamId: string, places: [number, string][]): TeamOrder => ({
  teamId,
  places: places.map(([position, name]) => ({ position, teamSlotId: `slot-${name}` })),
});

const stamp = (position: number, name: string) => ({ position, teamSlotId: `slot-${name}` });

describe('duelNumberOf: the number duel N is fought under', () => {
  it("is place N's number of the Order", () => {
    const order = orderOfPlaces(LYON, [
      [3, 'chloe'],
      [1, 'anna'],
      [2, 'ben'],
    ]);
    expect(duelNumberOf(order, 1)).toBe(3);
    expect(duelNumberOf(order, 2)).toBe(1);
  });

  it('is N past the places of the Order, and with no Order', () => {
    const order = orderOfPlaces(LYON, [
      [3, 'chloe'],
      [1, 'anna'],
      [2, 'ben'],
    ]);
    expect(duelNumberOf(order, 4)).toBe(4);
    expect(duelNumberOf(null, 2)).toBe(2);
  });
});

describe('foughtIn: who fought another regular duel', () => {
  it('names each member by the duel she fought, never the duel asked about', () => {
    const rows = [pick(LYON, 1, 1, 'anna'), pick(LYON, 2, 2, 'ben')];
    expect(foughtIn(rows, LYON, 3, 3)).toEqual(
      new Map([
        ['slot-anna', 1],
        ['slot-ben', 2],
      ]),
    );
    expect(foughtIn(rows, LYON, 2, 3)).toEqual(new Map([['slot-anna', 1]]));
  });

  it('is empty in the extra duel: any member may fight it (ruling 1308)', () => {
    const rows = [pick(LYON, 1, 1, 'anna'), pick(LYON, 2, 2, 'ben')];
    expect(foughtIn(rows, LYON, 4, 3)).toEqual(new Map());
  });

  it('a row with no duel is the pair of no duel', () => {
    expect(foughtIn([pick(LYON, null, 1, 'anna')], LYON, 2, 3)).toEqual(new Map());
  });

  it('a number with no member is nobody', () => {
    expect(foughtIn([pick(LILLE, 1, 1, null)], LILLE, 2, 3)).toEqual(new Map());
  });
});

describe('duelDefaultOf: who "Who fights?" pre-chooses for duel N', () => {
  it('Anna late: Ben fought duel 1 as 2, so duel 2 is Anna on her own number', () => {
    const rows = [pick(LYON, 1, 2, 'ben')];
    expect(holderOf(LYON_TEAM, rows, LYON, 2, null)).toEqual(stamp(2, 'ben'));
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 2, null, 3)).toEqual(stamp(1, 'anna'));
  });

  it('follows the Order: 3, 1, 2 puts Chloé in duel 1 and Anna in duel 2', () => {
    const order = orderOfPlaces(LYON, [
      [3, 'chloe'],
      [1, 'anna'],
      [2, 'ben'],
    ]);
    expect(holderOf(LYON_TEAM, [], LYON, 1, null)).toEqual(stamp(1, 'anna'));
    expect(duelDefaultOf(LYON_TEAM, [], LYON, 1, order, 3)).toEqual(stamp(3, 'chloe'));
    const rows = [pick(LYON, 1, 3, 'chloe')];
    expect(holderOf(LYON_TEAM, rows, LYON, 2, null)).toEqual(stamp(2, 'ben'));
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 2, order, 3)).toEqual(stamp(1, 'anna'));
  });

  it("when the number's holder fought, walks the Order's places: Chloé, not seat 2's Ben", () => {
    const order = orderOfPlaces(LYON, [
      [3, 'chloe'],
      [1, 'anna'],
      [2, 'ben'],
    ]);
    // The official put Anna in duel 1; duel 2 is fought under number 1, whose holder fought.
    const rows = [pick(LYON, 1, 1, 'anna')];
    expect(holderOf(LYON_TEAM, rows, LYON, 2, null)).toEqual(stamp(2, 'ben'));
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 2, order, 3)).toEqual(stamp(3, 'chloe'));
  });

  it('an empty seat with no Reserve pre-chooses nobody', () => {
    const rows = [pick(NANTES, 1, 1, 'emma'), pick(NANTES, 2, 2, 'farid')];
    expect(holderOf(NANTES_TEAM, rows, NANTES, 3, null)).toEqual({ position: 3, teamSlotId: null });
    expect(duelDefaultOf(NANTES_TEAM, rows, NANTES, 3, null, 3)).toBeNull();
  });

  it("a duel past the seats takes the Reserve, on the duel's number; the extra duel nobody", () => {
    const rows = [pick(LYON, 1, 1, 'anna'), pick(LYON, 2, 2, 'ben'), pick(LYON, 3, 3, 'chloe')];
    expect(holderOf(LYON_TEAM, rows, LYON, 4, null)).toEqual({ position: 4, teamSlotId: null });
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 4, null, 4)).toEqual(stamp(4, 'david'));
    const all = [...rows, pick(LYON, 4, 4, 'david')];
    expect(duelDefaultOf(LYON_TEAM, all, LYON, 5, null, 4)).toBeNull();
  });

  it('call 46: David fought duel 1 for an absent Anna, so duel 4 of 3 seats is Anna, not nobody', () => {
    const rows = [pick(LYON, 1, 1, 'david'), pick(LYON, 2, 2, 'ben'), pick(LYON, 3, 3, 'chloe')];
    // Number 4 has no member and David, the one Reserve, fought; seat 1's holder is David too.
    expect(holderOf(LYON_TEAM, rows, LYON, 4, null)).toEqual({ position: 4, teamSlotId: null });
    expect(holderOf(LYON_TEAM, rows, LYON, 1, null)).toEqual(stamp(1, 'david'));
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 4, null, 4)).toEqual(stamp(1, 'anna'));
  });

  it('a reload in the extra duel keeps its own pick: Ben, not nobody', () => {
    const rows = [
      pick(LYON, 1, 1, 'anna'),
      pick(LYON, 2, 2, 'ben'),
      pick(LYON, 3, 3, 'chloe'),
      pick(LYON, 4, 4, 'david'),
      pick(LYON, 5, 2, 'ben'),
    ];
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 5, null, 4)).toEqual(stamp(2, 'ben'));
  });

  it('after "Wrong Fighter" in duel 2 (Chloé took it over), duel 3 is Ben', () => {
    const rows = [pick(LYON, 1, 1, 'anna'), pick(LYON, 2, 2, 'ben'), pick(LYON, 2, 3, 'chloe')];
    expect(holderOf(LYON_TEAM, rows, LYON, 3, null)).toEqual(stamp(3, 'chloe'));
    expect(duelDefaultOf(LYON_TEAM, rows, LYON, 3, null, 3)).toEqual(stamp(2, 'ben'));
  });

  it("a reload keeps the duel's own pick: Yann, though the Order names Zoé at place 2", () => {
    const order = orderOfPlaces(PARIS, [
      [1, 'xavier'],
      [3, 'zoe'],
      [2, 'yann'],
    ]);
    const rows = [pick(PARIS, 1, 1, 'xavier'), pick(PARIS, 2, 2, 'yann')];
    expect(holderOf(PARIS_TEAM, rows, PARIS, 3, order)).toEqual(stamp(3, 'zoe'));
    expect(duelDefaultOf(PARIS_TEAM, rows, PARIS, 2, order, 3)).toEqual(stamp(2, 'yann'));
  });

  it("a removed member's seat is an empty seat: David on number 2", () => {
    // Ben's row lost its Person: the roster names him no more.
    const team: BoutTeam = {
      size: 3,
      members: [member('anna', 1), member('chloe', 3), member('david', null)],
    };
    const rows = [pick(LYON, 1, 1, 'anna'), { ...pick(LYON, null, 2, 'ben'), removed: true }];
    expect(holderOf(team, rows, LYON, 2, null)).toEqual({ position: 2, teamSlotId: null });
    expect(duelDefaultOf(team, rows, LYON, 2, null, 3)).toEqual(stamp(2, 'david'));
  });

  it("a duel's own pick of a member removed since falls through: David on number 2", () => {
    const team: BoutTeam = {
      size: 3,
      members: [member('anna', 1), member('chloe', 3), member('david', null)],
    };
    const rows = [pick(LYON, 1, 1, 'anna'), { ...pick(LYON, 2, 2, 'ben'), removed: true }];
    expect(duelDefaultOf(team, rows, LYON, 2, null, 3)).toEqual(stamp(2, 'david'));
  });
});
