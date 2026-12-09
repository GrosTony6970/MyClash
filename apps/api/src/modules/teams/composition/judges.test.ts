/**
 * One judge per kind of team rule (slice 7a, Calls 2, 3, 6 and 32; rulings 1221, 1222, 1315,
 * 1316). Each story is picked so that a judge reading the wrong members, or the wrong count,
 * answers differently.
 */
import { describe, expect, it } from 'vitest';
import { factsOf } from './composition.fixtures';
import { teamFactsOf } from './facts';
import { JUDGES } from './judges';

const LYON = 'lyon-amhe';
const PARIS = 'paris-escrime';
const LILLE = 'lille-hema';

describe('the Club rules read the Slot holders only (ruling 1315)', () => {
  const atLeast3 = { kind: 'club_same', min: 3 } as const;

  it('Lyon: Anna, Ben and Chloé of Lyon AMHE on the seats, Reserve David of Paris: meets', () => {
    const lyon = factsOf({
      size: 3,
      seats: [
        { name: 'Anna', club: LYON },
        { name: 'Ben', club: LYON },
        { name: 'Chloe', club: LYON },
      ],
      reserves: [{ name: 'David', club: PARIS }],
    });
    expect(JUDGES.club_same(atLeast3, lyon)).toEqual({
      kind: 'club_same',
      status: 'meets',
      numbers: { best: 3, min: 3 },
      personIds: [],
      reason: null,
    });
  });

  it('Anna and Ben of Lyon, seat 3 empty, Reserve David of Lyon: not complete, a Reserve fills no seat', () => {
    const lyon = factsOf({
      size: 3,
      seats: [{ name: 'Anna', club: LYON }, { name: 'Ben', club: LYON }, null],
      reserves: [{ name: 'David', club: LYON }],
    });
    expect(JUDGES.club_same(atLeast3, lyon)).toMatchObject({
      status: 'incomplete',
      numbers: { best: 2, min: 3 },
    });
  });

  it('Anna and Ben of Lyon and Victor of Lille on the seats: breaks, no empty seat can fix it', () => {
    const lyon = factsOf({
      size: 3,
      seats: [
        { name: 'Anna', club: LYON },
        { name: 'Ben', club: LYON },
        { name: 'Victor', club: LILLE },
      ],
    });
    expect(JUDGES.club_same(atLeast3, lyon)).toMatchObject({
      status: 'breaks',
      numbers: { best: 2, min: 3 },
    });
  });

  it('a member with no Club matches nobody', () => {
    const lyon = factsOf({ size: 2, seats: [{ name: 'Anna' }, { name: 'Ben' }] });
    expect(JUDGES.club_same({ kind: 'club_same', min: 2 }, lyon)).toMatchObject({
      status: 'breaks',
      numbers: { best: 0, min: 2 },
    });
  });

  it('at most 2 of one Club: two Lyon seats and a Lyon Reserve meet it', () => {
    const lyon = factsOf({
      size: 2,
      seats: [
        { name: 'Anna', club: LYON },
        { name: 'Ben', club: LYON },
      ],
      reserves: [{ name: 'David', club: LYON }],
    });
    expect(JUDGES.club_mixed({ kind: 'club_mixed', max: 2 }, lyon)).toEqual({
      kind: 'club_mixed',
      status: 'meets',
      numbers: { best: 2, max: 2 },
      personIds: [],
      reason: null,
    });
    expect(JUDGES.club_mixed({ kind: 'club_mixed', max: 1 }, lyon)).toMatchObject({
      status: 'breaks',
      numbers: { best: 2, max: 1 },
    });
  });
});

describe('women on the seats (slice 7b, Call 54; rulings 1222, 1224)', () => {
  const atLeast = (min: number) => ({ kind: 'women', min }) as const;
  const MAN = { gender: 'man' } as const;

  it('Paris: Xavier and Yann men, Zoé not known, Reserve Wendy a woman: missing, naming Zoé', () => {
    const paris = factsOf({
      size: 3,
      seats: [{ name: 'Xavier', ...MAN }, { name: 'Yann', ...MAN }, { name: 'Zoe' }],
      reserves: [{ name: 'Wendy', gender: 'woman' }],
    });
    expect(JUDGES.women(atLeast(1), paris)).toEqual({
      kind: 'women',
      status: 'missing',
      numbers: { count: 0, min: 1 },
      personIds: ['zoe'],
      reason: 'gender_unknown',
    });
  });

  it('Zoé a woman: meets', () => {
    const paris = factsOf({
      size: 3,
      seats: [
        { name: 'Xavier', ...MAN },
        { name: 'Yann', ...MAN },
        { name: 'Zoe', gender: 'woman' },
      ],
    });
    expect(JUDGES.women(atLeast(1), paris)).toMatchObject({
      status: 'meets',
      numbers: { count: 1, min: 1 },
      personIds: [],
      reason: null,
    });
  });

  it('Sam says "other": known, not a woman; no seat empty: breaks', () => {
    const team = factsOf({
      size: 3,
      seats: [
        { name: 'Xavier', ...MAN },
        { name: 'Yann', ...MAN },
        { name: 'Sam', gender: 'other' },
      ],
    });
    expect(JUDGES.women(atLeast(1), team)).toMatchObject({
      status: 'breaks',
      numbers: { count: 0, min: 1 },
      personIds: [],
      reason: null,
    });
  });

  it('at least 2: Emma a woman, Farid a man, seat 3 empty: not complete', () => {
    const team = factsOf({
      size: 3,
      seats: [{ name: 'Emma', gender: 'woman' }, { name: 'Farid', ...MAN }, null],
    });
    expect(JUDGES.women(atLeast(2), team)).toMatchObject({
      status: 'incomplete',
      numbers: { count: 1, min: 2 },
    });
  });

  it('at least 2: two men and one not known: breaks, no knowing can fix it', () => {
    const team = factsOf({
      size: 3,
      seats: [{ name: 'Xavier', ...MAN }, { name: 'Yann', ...MAN }, { name: 'Zoe' }],
    });
    expect(JUDGES.women(atLeast(2), team)).toMatchObject({
      status: 'breaks',
      numbers: { count: 0, min: 2 },
      personIds: [],
    });
  });
});

describe('the size and the Reserves', () => {
  it('a size outside the rule breaks it; an absent bound is no number', () => {
    expect(JUDGES.size({ kind: 'size', min: 3, max: 3 }, factsOf({ size: 4 }))).toEqual({
      kind: 'size',
      status: 'breaks',
      numbers: { size: 4, min: 3, max: 3 },
      personIds: [],
      reason: null,
    });
    expect(JUDGES.size({ kind: 'size', min: 3 }, factsOf({ size: 4 }))).toMatchObject({
      status: 'meets',
      numbers: { size: 4, min: 3 },
    });
    expect(JUDGES.size({ kind: 'size', min: 3 }, factsOf({ size: 2 })).status).toBe('breaks');
  });

  it('two Reserves under at most one breaks it', () => {
    const lyon = factsOf({
      size: 1,
      seats: [{ name: 'Anna' }],
      reserves: [{ name: 'Ben' }, { name: 'David' }],
    });
    expect(JUDGES.reserves({ kind: 'reserves', max: 1 }, lyon)).toMatchObject({
      status: 'breaks',
      numbers: { count: 2, max: 1 },
    });
    expect(JUDGES.reserves({ kind: 'reserves', max: 2 }, lyon).status).toBe('meets');
  });
});

describe('the cap counts the best max(size, most duels) named members (rulings 1222, 1316, 1221)', () => {
  const cap = { kind: 'team_rating_total', max: 4500, unratedAs: 1200 } as const;
  const lyon = (mostDuels: number | null) =>
    factsOf({
      size: 3,
      seats: [
        { name: 'Anna', rated: 1500 },
        { name: 'Ben', rated: 1300 },
        { name: 'Paul', rated: 'unrated' },
      ],
      reserves: [{ name: 'Chloe', rated: 1700 }],
      mostDuels,
    });

  it('no series of duels: the best 3, Reserve Chloé in, 1700 + 1500 + 1300 = 4500, meets', () => {
    expect(JUDGES.team_rating_total(cap, lyon(null))).toEqual({
      kind: 'team_rating_total',
      status: 'meets',
      numbers: { total: 4500, max: 4500, count: 3 },
      personIds: [],
      reason: null,
    });
  });

  it('a series of 4 duels: the best 4, unrated Paul counts 1200, never 0: 5700, breaks', () => {
    expect(JUDGES.team_rating_total(cap, lyon(4))).toEqual({
      kind: 'team_rating_total',
      status: 'breaks',
      numbers: { total: 5700, max: 4500, count: 4 },
      personIds: [],
      reason: null,
    });
  });

  it('Nantes, 2 named of 3 seats at 900 each, cap 2000: an empty seat counts nothing, 1800, meets', () => {
    const nantes = factsOf({
      size: 3,
      seats: [{ name: 'Anna', rated: 900 }, { name: 'Ben', rated: 900 }, null],
    });
    expect(
      JUDGES.team_rating_total({ kind: 'team_rating_total', max: 2000, unratedAs: 1200 }, nantes),
    ).toMatchObject({ status: 'meets', numbers: { total: 1800, max: 2000, count: 3 } });
  });
});

describe('a rating not taken, and no weapon (Call 6)', () => {
  it('Anna rated in longsword while the Tournament fights rapier: not taken, missing, named', () => {
    const lyon = teamFactsOf({
      tournament: { weapon: 'rapier', ruleset_config: null },
      size: 2,
      seats: [
        { position: 1, personId: 'anna' },
        { position: 2, personId: 'ben' },
      ],
      reserves: [],
      frozen: [
        { personId: 'anna', weapon: 'longsword', rating: 1490 },
        { personId: 'ben', weapon: 'rapier', rating: 1300 },
      ],
      fresh: new Map(),
    });
    expect(
      JUDGES.team_rating_total({ kind: 'team_rating_total', max: 4000, unratedAs: 1000 }, lyon),
    ).toEqual({
      kind: 'team_rating_total',
      status: 'missing',
      numbers: { total: 1300, max: 4000, count: 2 },
      personIds: ['anna'],
      reason: 'rating_not_taken',
    });
  });

  it('no weapon: both rating kinds are missing, reason no_weapon', () => {
    const lyon = factsOf({ size: 1, seats: [{ name: 'Anna', rated: 1500 }], weapon: null });
    expect(
      JUDGES.team_rating_total({ kind: 'team_rating_total', max: 4000, unratedAs: 1000 }, lyon),
    ).toEqual({
      kind: 'team_rating_total',
      status: 'missing',
      numbers: { max: 4000, count: 1 },
      personIds: [],
      reason: 'no_weapon',
    });
    expect(
      JUDGES.member_rating({ kind: 'member_rating', max: 1700, unratedAs: 1000 }, lyon),
    ).toEqual({
      kind: 'member_rating',
      status: 'missing',
      numbers: { max: 1700 },
      personIds: [],
      reason: 'no_weapon',
    });
  });

  it('over the cap beside a member not taken: breaks, a member more cannot lower the best count', () => {
    const lyon = factsOf({
      size: 3,
      seats: [
        { name: 'Anna', rated: 1500 },
        { name: 'Ben', rated: 1300 },
        { name: 'Paul', rated: 'none' },
      ],
    });
    expect(
      JUDGES.team_rating_total({ kind: 'team_rating_total', max: 2500, unratedAs: 1200 }, lyon),
    ).toMatchObject({ status: 'breaks', numbers: { total: 2800, max: 2500, count: 3 } });
  });
});

describe('the rating range per member reads the Slot holders only (Call 32)', () => {
  const atMost1700 = { kind: 'member_rating', max: 1700, unratedAs: 1000 } as const;
  const seats = [
    { name: 'Anna', rated: 1500 },
    { name: 'Ben', rated: 1300 },
  ] as const;

  it('Reserve David at 1820: meets, he breaks nothing until he holds a seat', () => {
    const lyon = factsOf({
      size: 3,
      seats: [...seats, { name: 'Chloe', rated: 1600 }],
      reserves: [{ name: 'David', rated: 1820 }],
    });
    expect(JUDGES.member_rating(atMost1700, lyon)).toEqual({
      kind: 'member_rating',
      status: 'meets',
      numbers: { max: 1700 },
      personIds: [],
      reason: null,
    });
    // The cap of the same team counts David (ruling 1316): 1820 + 1600 + 1500.
    expect(
      JUDGES.team_rating_total({ kind: 'team_rating_total', max: 5000, unratedAs: 1000 }, lyon)
        .numbers,
    ).toEqual({ total: 4920, max: 5000, count: 3 });
  });

  it('seat holder Chloé at 1820: breaks, naming her', () => {
    const lyon = factsOf({ size: 3, seats: [...seats, { name: 'Chloe', rated: 1820 }] });
    expect(JUDGES.member_rating(atMost1700, lyon)).toEqual({
      kind: 'member_rating',
      status: 'breaks',
      numbers: { max: 1700 },
      personIds: ['chloe'],
      reason: null,
    });
  });

  it('below the floor breaks, naming who; above and below at once names both sides', () => {
    // Chloé above and Ben below: one save must fix both, so both are named and both bounds sent.
    const lyon = factsOf({ size: 3, seats: [...seats, { name: 'Chloe', rated: 1820 }] });
    const range = { kind: 'member_rating', min: 1400, max: 1700, unratedAs: 1000 } as const;
    expect(JUDGES.member_rating(range, lyon)).toMatchObject({
      status: 'breaks',
      numbers: { min: 1400, max: 1700 },
      personIds: ['chloe', 'ben'],
    });
    const low = factsOf({ size: 2, seats: [...seats] });
    expect(JUDGES.member_rating(range, low)).toMatchObject({
      status: 'breaks',
      numbers: { min: 1400 },
      personIds: ['ben'],
    });
  });

  it('a Reserve with no rating taken: meets; a seat holder with none: missing, named', () => {
    const reserve = factsOf({
      size: 2,
      seats: [...seats],
      reserves: [{ name: 'David', rated: 'none' }],
    });
    expect(JUDGES.member_rating(atMost1700, reserve).status).toBe('meets');
    const seated = factsOf({ size: 3, seats: [...seats, { name: 'David', rated: 'none' }] });
    expect(JUDGES.member_rating(atMost1700, seated)).toEqual({
      kind: 'member_rating',
      status: 'missing',
      numbers: { max: 1700 },
      personIds: ['david'],
      reason: 'rating_not_taken',
    });
  });
});
