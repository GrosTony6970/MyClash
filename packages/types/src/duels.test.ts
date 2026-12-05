import { describe, expect, it } from 'vitest';
import { duelLadder, duelPairOf, fighterKeyOf } from './duels';
import type { OnPisteRow } from './lineups';
import {
  computePenaltySanction,
  type ExistingPenaltyForSanction,
  type PenaltyRulesetEntry,
} from './penalties';

const LYON = 'team-lyon';
const PARIS = 'team-paris';

const row = (over: Partial<OnPisteRow>): OnPisteRow => ({
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2026-12-01T10:00:00.000Z',
  voided: false,
  duel: 1,
  ...over,
});

const ANNA = row({});
const BEN = row({ turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: 2 });
const XAVIER = row({ teamId: PARIS, teamSlotId: 'slot-xavier', name: 'Xavier', duel: 2 });

describe('duelPairOf: who fights duel N for one team', () => {
  it('is the row of that duel, of that team', () => {
    expect(duelPairOf([ANNA, BEN, XAVIER], LYON, 2)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
      name: 'Ben',
      removed: false,
    });
  });

  it('after "Wrong Fighter" (a later turn of duel 2) is the later Fighter', () => {
    const chloe = row({ turn: 3, position: 3, teamSlotId: 'slot-chloe', name: 'Chloé', duel: 2 });
    // Chloé took duel 2 over from Ben; Anna is still duel 1's.
    expect(duelPairOf([ANNA, BEN, chloe], LYON, 2)?.teamSlotId).toBe('slot-chloe');
    expect(duelPairOf([ANNA, BEN, chloe], LYON, 1)?.teamSlotId).toBe('slot-anna');
  });

  it('a row with no duel (a relay row, an old pad) is the pair of no duel', () => {
    expect(duelPairOf([row({ duel: null }), row({ duel: undefined })], LYON, 1)).toBeNull();
  });

  it('a voided row is the pair of no duel', () => {
    expect(duelPairOf([{ ...BEN, voided: true }], LYON, 2)).toBeNull();
  });
});

describe('fighterKeyOf: the key a card counts under (ruling 1244)', () => {
  const BEN_ON = { position: 2, teamSlotId: 'slot-ben', name: 'Ben', removed: false };
  /** A team of 3 seats in a bout of 3 duels. */
  const THREE = { size: 3, rounds: 3 };

  it('the stamp names a row: that row', () => {
    expect(fighterKeyOf({ teamSlotId: 'slot-david', position: 3 }, BEN_ON, 2, THREE)).toBe(
      'slot:slot-david',
    );
  });

  it('the stamp names a number only: that number', () => {
    expect(fighterKeyOf({ teamSlotId: null, position: 2 }, BEN_ON, 2, THREE)).toBe('seat:2');
  });

  it('no stamp: the pair of its duel, its row', () => {
    expect(fighterKeyOf(null, BEN_ON, 2, THREE)).toBe('slot:slot-ben');
  });

  it('no stamp: the pair of its duel, its number when it names no member', () => {
    const nameless = { ...BEN_ON, teamSlotId: null, name: null };
    expect(fighterKeyOf(null, nameless, 2, THREE)).toBe('seat:2');
  });

  it('no stamp, no pair, a duel within the seats: duel N is seat N (1239)', () => {
    expect(fighterKeyOf(null, null, 3, THREE)).toBe('seat:3');
  });

  it('no stamp, no pair, past the seats (duel 4 of a 3-seat team, the extra duel): the duel', () => {
    expect(fighterKeyOf(null, null, 4, { size: 3, rounds: 4 })).toBe('duel:4');
    expect(fighterKeyOf(null, null, 5, { size: 3, rounds: 4 })).toBe('duel:5');
  });

  it('no stamp, no pair, the extra duel of a team with a seat 5: the duel, never seat 5 (call 17)', () => {
    // Lille has 5 seats and fights 4 duels; the extra duel shows no number (`duelListOf`).
    expect(fighterKeyOf(null, null, 5, { size: 5, rounds: 4 })).toBe('duel:5');
  });
});

describe('duelLadder: the count follows the Fighter inside the series', () => {
  // A 3-step entry: yellow, yellow, red.
  const ENTRY: PenaltyRulesetEntry = {
    groupNumber: 4,
    refNumber: '4',
    shortName: 'Leaving the piste',
    description: 'Leaving the piste',
    sanctions: ['yellow', 'yellow', 'red'],
  };
  const prior = (fighterKey: string | null | undefined): ExistingPenaltyForSanction => ({
    sideId: LYON,
    groupNumber: 4,
    card: 'yellow',
    source: 'ruleset',
    voided: false,
    ...(fighterKey !== undefined && { fighterKey }),
  });

  it("Ben's offence after Anna's is his first: occurrence 1, where the team's count says 2", () => {
    const priors = [prior('slot:slot-anna')];
    expect(computePenaltySanction(ENTRY, priors, LYON).groupOccurrence).toBe(2);
    expect(
      computePenaltySanction(ENTRY, duelLadder(priors, 'slot:slot-ben'), 'slot:slot-ben'),
    ).toMatchObject({ card: 'yellow', groupOccurrence: 1 });
  });

  it("Ben's second is his second", () => {
    const priors = [prior('slot:slot-anna'), prior('slot:slot-ben')];
    expect(
      computePenaltySanction(ENTRY, duelLadder(priors, 'slot:slot-ben'), 'slot:slot-ben'),
    ).toMatchObject({ groupOccurrence: 2 });
  });

  it('each prior counts under its key, as its sideId', () => {
    expect(duelLadder([prior('slot:slot-ben'), prior('seat:2')], 'slot:slot-ben')).toEqual([
      { ...prior('slot:slot-ben'), sideId: 'slot:slot-ben' },
    ]);
  });

  it('a prior with no key (an old pad sent it back) counts for nobody', () => {
    const priors = [prior(undefined), prior(null)];
    expect(duelLadder(priors, 'slot:slot-ben')).toEqual([]);
  });
});
