import { describe, expect, it } from 'vitest';
import { finalPlaces, type FinalPlaces, type PoolEntry } from './final-ranking';
import { mk, poolEntry } from './final-ranking-test-helpers';
import type { LevelPick } from './level-picks';

/**
 * Two Fighters exactly level: the alphabet gave "Alice" gold and "Zoe" silver, and nobody was told
 * (operator, 2026-12-27: the organiser is asked, for every place, and may share it).
 */
const POOLS = { phaseType: 'pools' as const };
const SWISS = { phaseType: 'swiss' as const };
/** Alice and Zoe level for 1st, Ben 3rd, Marc and Tom level for 4th. */
const FIELD: PoolEntry[] = (
  [
    ['alice', 1],
    ['zoe', 1],
    ['ben', 3],
    ['marc', 4],
    ['tom', 4],
  ] as const
).map(([id, poolRank]) => ({ ...poolEntry(id, 0), poolRank }));
const pick = (...groups: string[][]): LevelPick => ({ kind: 'places', groups });
const placed = ({ entries }: FinalPlaces) => entries.map((e) => `${e.place} ${e.entrantId}`);
const open = ({ levelRuns }: FinalPlaces) =>
  levelRuns
    .filter((run) => run.state === 'open')
    .map(({ place, sides }) => `${place}: ${sides.map((s) => s.entrantId).join(' ')}`);

describe('finalPlaces: sides exactly level', () => {
  it('are open, each run with its place, down to the last one', () => {
    expect(open(finalPlaces([], FIELD, { bracket: POOLS }))).toEqual([
      '1: alice zoe',
      '4: marc tom',
    ]);
    expect(open(finalPlaces([], FIELD, { bracket: SWISS }))).toEqual([
      '1: alice zoe',
      '4: marc tom',
    ]);
  });

  it('take the order picked, or share the place, and the next one counts them all', () => {
    const picks = [pick(['zoe'], ['alice']), pick(['marc', 'tom'])];
    const answer = finalPlaces([], FIELD, { bracket: POOLS, picks });

    expect(placed(answer)).toEqual(['1 zoe', '2 alice', '3 ben', '4 marc', '4 tom']);
    // Still named, so that the organiser can change an answer.
    expect(answer.levelRuns.map(({ place, state }) => [place, state])).toEqual([
      [1, 'ordered'],
      [4, 'shared'],
    ]);
  });

  it('share the medal of a shared place in a Swiss phase', () => {
    const picks = [pick(['alice', 'zoe']), pick(['tom'], ['marc'])];
    const { entries } = finalPlaces([], FIELD, { bracket: SWISS, picks });

    expect(entries.map((e) => e.resultKind)).toEqual([
      'champion',
      'champion',
      'third',
      'fourth',
      'swiss',
    ]);
  });

  /** Zoe beats Ben in the final; Alice and Tom lost a semi-final, and no bronze bout is fought. */
  const BRACKET = [
    mk(1, 1, 'zoe', 5, 'alice', 3),
    mk(1, 2, 'ben', 5, 'tom', 3),
    mk(2, 1, 'zoe', 5, 'ben', 3),
  ];

  it('wait only where the bracket did not part them', () => {
    const level = FIELD.map((entry) => ({ ...entry, poolRank: 1 }));
    // All five were level after the Pools. Two of them lost a semi-final; Marc is alone below.
    expect(open(finalPlaces(BRACKET, level))).toEqual(['3: alice tom']);
    expect(open(finalPlaces(BRACKET, FIELD))).toEqual([]);
  });

  // Tom was given the last seat, Alice was not asked about. Both lost a semi-final.
  it('wait though an answer about the bracket seats named one of them', () => {
    const level = FIELD.map((entry) => ({ ...entry, poolRank: 1 }));
    const seats: LevelPick = { kind: 'seats', groups: [['tom'], ['marc', 'alice']] };
    expect(open(finalPlaces(BRACKET, level, { picks: [seats] }))).toEqual(['3: alice tom']);
  });

  it('wait among those who never reached the bracket', () => {
    const out = [...FIELD, { ...poolEntry('una', 0), poolRank: 4 }];
    expect(open(finalPlaces(BRACKET, out))).toEqual(['5: marc una']);
  });

  // With no Pools nobody has a rank to be level on: the names order one round's losers, as before.
  it('are not asked about when the Tournament has no Pools', () => {
    const answer = finalPlaces(BRACKET, []);
    expect(placed(answer)).toEqual(['1 zoe', '2 ben', '3 alice', '4 tom']);
    expect(open(answer)).toEqual([]);
  });
});
