import { describe, expect, it } from 'vitest';
import { nextTurnOf, onPisteOf, onPisteRow, type LineupRow, type OnPiste } from './lineups';

const LYON = 'team-lyon';
const PARIS = 'team-paris';

const row = (over: Partial<LineupRow>): LineupRow => ({
  id: 'row',
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2026-12-01T10:00:00.000Z',
  recordedAt: '2026-12-01T10:00:00.500Z',
  voided: false,
  ...over,
});

const anna = row({});
const ben = row({ turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben' });
const ANNA: OnPiste = { position: 1, teamSlotId: 'slot-anna', name: 'Anna', removed: false };
const BEN: OnPiste = { position: 2, teamSlotId: 'slot-ben', name: 'Ben', removed: false };

const CASES: ReadonlyArray<{
  name: string;
  rows: LineupRow[];
  on: OnPiste | null;
  nextTurn: number;
}> = [
  { name: 'the highest turn wins', rows: [anna, ben], on: BEN, nextTurn: 3 },
  { name: 'the highest turn wins in any order', rows: [ben, anna], on: BEN, nextTurn: 3 },
  {
    name: 'the highest turn wins over a later tap of a lower turn',
    rows: [row({ occurredAt: '2026-12-01T11:00:00.000Z' }), ben],
    on: BEN,
    nextTurn: 3,
  },
  {
    name: 'a voided row is ignored',
    rows: [anna, { ...ben, voided: true }],
    on: ANNA,
    nextTurn: 2,
  },
  {
    name: 'a team with voided rows only starts again',
    rows: [{ ...anna, voided: true }],
    on: null,
    nextTurn: 1,
  },
  {
    name: 'a tie goes to the later tap',
    rows: [anna, { ...ben, turn: 1, occurredAt: '2026-12-01T10:00:00.001Z' }],
    on: BEN,
    nextTurn: 2,
  },
  {
    name: 'a tie goes to the later tap in any order',
    rows: [{ ...ben, turn: 1, occurredAt: '2026-12-01T10:00:00.001Z' }, anna],
    on: BEN,
    nextTurn: 2,
  },
  {
    // As text, '11:00' at +02:00 comes after '10:00' Z; as a time it comes one hour before.
    name: 'a tie is judged on the time, not on its text',
    rows: [{ ...ben, turn: 1, occurredAt: '2026-12-01T11:00:00.000+02:00' }, anna],
    on: ANNA,
    nextTurn: 2,
  },
  { name: 'a team with no row has nobody on', rows: [], on: null, nextTurn: 1 },
  {
    name: "the other team's rows are ignored",
    rows: [anna, { ...ben, teamId: PARIS, turn: 5 }],
    on: ANNA,
    nextTurn: 2,
  },
  {
    name: 'a removed member keeps the number',
    rows: [anna, row({ turn: 2, position: 3, teamSlotId: 'slot-x', name: null, removed: true })],
    on: { position: 3, teamSlotId: 'slot-x', name: null, removed: true },
    nextTurn: 3,
  },
];

describe('onPisteOf', () => {
  it.each(CASES)('$name', ({ rows, on }) => {
    expect(onPisteOf(rows, LYON)).toEqual(on);
  });
});

describe('nextTurnOf', () => {
  it.each(CASES)('$name', ({ rows, nextTurn }) => {
    expect(nextTurnOf(rows, LYON)).toBe(nextTurn);
  });
});

// The row `onPisteOf` reads, given back whole: its tap time says since when that Fighter is on.
describe('onPisteRow', () => {
  const onOf = (chosen: LineupRow | null) =>
    chosen && {
      position: chosen.position,
      teamSlotId: chosen.teamSlotId,
      name: chosen.name,
      removed: chosen.removed,
    };

  it.each(CASES)('$name', ({ rows, on }) => {
    const chosen = onPisteRow(rows, LYON);
    expect(onOf(chosen)).toEqual(on);
    if (chosen !== null) expect(rows).toContain(chosen);
  });

  it('gives the later tap of a tie, with its own time', () => {
    const later = { ...ben, turn: 1, occurredAt: '2026-12-01T10:00:00.001Z' };
    expect(onPisteRow([anna, later], LYON)).toBe(later);
    expect(onPisteRow([later, anna], LYON)).toBe(later);
  });
});
