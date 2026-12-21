/**
 * Who holds each place of a board unit (`unit-places.ts`; rulings 1064 and 1068): a place shared bout
 * by bout is one place with two people, two assessors are two places, and nobody is hidden.
 */
import { describe, expect, it } from 'vitest';
import { boutsOfUnit, placesOf, rowsOfPlace, type DutyRow } from './unit-places';

const BOUTS = ['m1', 'm2', 'm3', 'm4', 'm5'];
const unit = (
  kind: 'pool' | 'swiss' = 'pool',
  statuses: Record<string, string> = {},
  ids = BOUTS,
) =>
  ({
    id: 'u1',
    kind,
    matches: ids.map((id) => ({ id, status: statuses[id] ?? 'scheduled' })),
  }) as unknown as Parameters<typeof placesOf>[0];

let next = 0;
const duty = (person: string, role: string, on: { pool?: true; match?: string }): DutyRow => ({
  id: `d-${next++}-${person}`,
  person_id: person,
  role,
  pool_id: on.pool ? 'u1' : null,
  match_id: on.match ?? null,
  status: 'assigned',
  auto_assigned: false,
});
const on = (person: string, role: string, matches: string[]) =>
  matches.map((match) => duty(person, role, { match }));

const slot = (index: number, ...allowedSkillIds: string[]) => ({ index, allowedSkillIds });
const DIRECTOR = [slot(1, 'director')];
const TWO_ASSESSORS = [slot(1, 'director'), slot(2, 'assessor'), slot(3, 'assessor')];

const shown = (...args: Parameters<typeof placesOf>) =>
  Object.fromEntries(
    [...placesOf(...args)].map(([index, place]) => [
      index,
      place.map((holder) => `${holder.personId}: ${holder.matchIds.length}`),
    ]),
  );

describe('the places of a unit', () => {
  it('a Pool held whole is one person on every bout', () => {
    expect(shown(unit(), DIRECTOR, [duty('Paul', 'director', { pool: true })])).toEqual({
      1: ['Paul: 5'],
    });
  });

  it('a place shared bout by bout shows both, the one with most bouts first', () => {
    const duties = [
      ...on('Paul', 'director', ['m1', 'm2']),
      ...on('Marc', 'director', BOUTS.slice(2)),
    ];
    expect(shown(unit(), DIRECTOR, duties)).toEqual({ 1: ['Marc: 3', 'Paul: 2'] });
  });

  it('an incomplete place shows how many bouts are held', () => {
    expect(shown(unit(), DIRECTOR, on('Marc', 'director', ['m2', 'm4']))).toEqual({
      1: ['Marc: 2'],
    });
  });

  it('a bout row takes its bout from the Pool’s holder, in its own role only', () => {
    const duties = [
      duty('Paul', 'director', { pool: true }),
      duty('Anna', 'assessor', { pool: true }),
      duty('Marc', 'director', { match: 'm1' }),
    ];
    expect(shown(unit(), TWO_ASSESSORS, duties)).toEqual({
      1: ['Paul: 4', 'Marc: 1'],
      2: ['Anna: 5'],
      3: [],
    });
  });

  it('two assessors take two places', () => {
    const duties = [
      duty('Léo', 'assessor', { pool: true }),
      duty('Anna', 'assessor', { pool: true }),
    ];
    expect(shown(unit(), TWO_ASSESSORS, duties)).toEqual({ 1: [], 2: ['Anna: 5'], 3: ['Léo: 5'] });
  });

  it('two assessors, one of them two people bout by bout: three people, two places', () => {
    const duties = [
      ...on('Anna', 'assessor', BOUTS),
      ...on('Léo', 'assessor', ['m1', 'm2']),
      ...on('Zoé', 'assessor', ['m3', 'm4', 'm5']),
    ];
    expect(shown(unit(), TWO_ASSESSORS, duties)).toEqual({
      1: [],
      2: ['Anna: 5'],
      3: ['Zoé: 3', 'Léo: 2'],
    });
  });

  it('more people than places: the last place of the role shows whoever is left', () => {
    const duties = ['Paul', 'Marc'].map((person) => duty(person, 'director', { pool: true }));
    expect(shown(unit(), DIRECTOR, duties)).toEqual({ 1: ['Marc: 5', 'Paul: 5'] });
  });

  it('a Pool with no bout yet: two assessors are still two places', () => {
    const duties = ['Anna', 'Léo'].map((person) => duty(person, 'assessor', { pool: true }));
    expect(shown(unit('pool', {}, []), TWO_ASSESSORS, duties)).toEqual({
      1: [],
      2: ['Anna: 0'],
      3: ['Léo: 0'],
    });
  });

  it('a place that allows two roles takes the first one somebody holds', () => {
    const duties = [duty('Léo', 'table', { pool: true })];
    expect(shown(unit(), [slot(1, 'director', 'table'), slot(2, 'table')], duties)).toEqual({
      1: ['Léo: 5'],
      2: [],
    });
  });

  it('a voided bout is no bout, and a Swiss crew is counted on the bouts of its round', () => {
    expect(boutsOfUnit(unit('pool', { m5: 'voided' }))).toEqual(['m1', 'm2', 'm3', 'm4']);
    const duties = on('Marc', 'director', BOUTS);
    expect(shown(unit('swiss', { m5: 'voided' }), DIRECTOR, duties)).toEqual({ 1: ['Marc: 4'] });
  });
});

describe('what "Unassign" takes off', () => {
  const ids = (rows: DutyRow[]) => rows.map((row) => row.id).sort();

  it('the whole place, whoever shares it, and nobody of another place', () => {
    const paul = on('Paul', 'director', ['m1', 'm2']);
    const marc = on('Marc', 'director', ['m3', 'm4', 'm5']);
    const anna = [duty('Anna', 'assessor', { pool: true })];
    const leo = [duty('Léo', 'assessor', { pool: true })];
    const duties = [...paul, ...marc, ...anna, ...leo];
    const taken = (rowId: string) => rowsOfPlace(unit(), TWO_ASSESSORS, duties, rowId).sort();
    expect(taken(paul[0]!.id)).toEqual(ids([...paul, ...marc]));
    expect(taken(anna[0]!.id)).toEqual(ids(anna));
  });

  it('a role the unit has no place for goes with its person, and no other', () => {
    const table = on('Léo', 'table', ['m1', 'm2']);
    const duties = [...table, ...on('Zoé', 'table', ['m3'])];
    expect(rowsOfPlace(unit(), DIRECTOR, duties, table[0]!.id).sort()).toEqual(ids(table));
  });

  it('a Pool row nobody can see any more goes alone', () => {
    const hidden = duty('Paul', 'director', { pool: true });
    const duties = [hidden, ...on('Marc', 'director', BOUTS)];
    expect(rowsOfPlace(unit(), DIRECTOR, duties, hidden.id)).toEqual([hidden.id]);
  });
});
