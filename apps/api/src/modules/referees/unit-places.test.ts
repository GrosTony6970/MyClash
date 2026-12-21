/**
 * Who holds each place of a board unit (`unit-places.ts`; rulings 1064 and 1068): a place shared bout
 * by bout is one place with two people, two assessors are two places, and nobody is hidden.
 */
import { describe, expect, it } from 'vitest';
import {
  boutsOfUnit,
  crewByBout,
  otherRolesHeld,
  placesOf,
  rowsOfPlace,
  standingByRow,
  type DutyRow,
} from './unit-places';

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

describe('where a duty stands', () => {
  const stands = (statuses: Record<string, string>, duties: DutyRow[]) => {
    const standing = standingByRow(unit('pool', statuses), duties);
    return duties.map((row) => `${row.person_id}: ${standing.get(row.id)?.progress}`);
  };

  it.each([
    ['waiting', { m1: 'voided' }],
    ['started', { m1: 'running' }],
    ['started', { m1: 'completed' }],
    ['over', { m1: 'completed', m2: 'completed', m3: 'completed', m4: 'voided', m5: 'completed' }],
  ])('a whole Pool is %s when its bouts are %o', (progress, statuses) => {
    expect(stands(statuses, [duty('Paul', 'director', { pool: true })])).toEqual([
      `Paul: ${progress}`,
    ]);
  });

  // The Pool has five bouts: those he does not hold are not his to come.
  it.each<[boolean, string[], Record<string, string>]>([
    [true, ['m1', 'm2'], {}],
    [true, ['m1', 'm2', 'm3'], { m1: 'running', m2: 'completed' }],
    [false, ['m1', 'm2'], { m1: 'completed', m2: 'completed' }],
    [false, ['m1', 'm2'], { m1: 'completed', m2: 'running' }],
    [false, ['m1', 'm4'], { m1: 'completed', m4: 'voided' }],
  ])('something is still to come: %s for who holds %o in %o', (toCome, held, statuses) => {
    const his = on('Marc', 'director', held);
    const standing = standingByRow(unit('pool', statuses), his);
    expect(standing.get(his[0]!.id)?.toCome).toBe(toCome);
  });

  it('is asked of the bouts each one holds, in their own role', () => {
    const duties = [
      duty('Paul', 'director', { pool: true }),
      ...on('Marc', 'director', ['m1', 'm2']),
      // He is at the table of the bout Marc directs.
      ...on('Paul', 'table', ['m2']),
    ];
    expect(stands({ m1: 'completed', m2: 'running' }, duties)).toEqual([
      'Paul: waiting',
      'Marc: started',
      'Marc: started',
      'Paul: started',
    ]);
    expect(stands({ m1: 'completed', m2: 'completed', m3: 'running' }, duties)).toEqual([
      'Paul: started',
      'Marc: over',
      'Marc: over',
      'Paul: over',
    ]);
  });

  it('a Pool duty whose every bout is somebody else’s waits', () => {
    const duties = [duty('Paul', 'director', { pool: true }), ...on('Marc', 'director', BOUTS)];
    expect(stands({ m1: 'completed' }, duties)[0]).toBe('Paul: waiting');
  });
});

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

  it('a place that allows two roles shows whoever holds either, when no later place would', () => {
    const duties = [
      ...on('Paul', 'director', ['m1', 'm2', 'm3']),
      ...on('Marc', 'assessor', ['m4']),
      // On a bout nobody of the first place is on: still the second place's.
      ...on('Léo', 'table', ['m5']),
    ];
    const places = [slot(1, 'director', 'assessor', 'table'), slot(2, 'table')];
    expect(shown(unit(), places, duties)).toEqual({ 1: ['Paul: 3', 'Marc: 1'], 2: ['Léo: 1'] });
  });

  it('somebody in two roles of one place is in it once, on the bouts of both', () => {
    const duties = [
      ...on('Zoé', 'director', ['m3', 'm4', 'm5']),
      ...on('Marc', 'director', ['m1', 'm2']),
      ...on('Marc', 'assessor', ['m2', 'm3', 'm4']),
    ];
    const places = [slot(1, 'director', 'assessor')];
    expect(shown(unit(), places, duties)).toEqual({ 1: ['Marc: 4', 'Zoé: 3'] });
    const marc = duties.filter((row) => row.person_id === 'Marc');
    expect(rowsOfPlace(unit(), places, duties, marc[0]!.id).sort()).toEqual(
      duties.map((row) => row.id).sort(),
    );
  });

  it('a unit whose every bout is voided keeps them, so its places still show who holds them', () => {
    const gone = Object.fromEntries(BOUTS.map((id) => [id, 'voided']));
    expect(boutsOfUnit(unit('swiss', gone))).toEqual(BOUTS);
    expect(shown(unit('swiss', gone), DIRECTOR, on('Marc', 'director', BOUTS))).toEqual({
      1: ['Marc: 5'],
    });
  });

  it('a voided bout is no bout, and a Swiss crew is counted on the bouts of its round', () => {
    expect(boutsOfUnit(unit('pool', { m5: 'voided' }))).toEqual(['m1', 'm2', 'm3', 'm4']);
    const duties = on('Marc', 'director', BOUTS);
    expect(shown(unit('swiss', { m5: 'voided' }), DIRECTOR, duties)).toEqual({ 1: ['Marc: 4'] });
  });
});

describe('who referees each bout', () => {
  const said = (...args: Parameters<typeof crewByBout>) =>
    crewByBout(...args).map(({ matchId, status, started, referees }) => [
      matchId,
      status,
      started,
      referees.map(({ role, refereeId }) => `${role}: ${refereeId}`),
    ]);

  it('role by role, a fought bout too, and never a voided one', () => {
    const duties = [
      ...on('Paul', 'director', ['m1', 'm3']),
      ...on('Anna', 'assessor', ['m1']),
      ...on('Léo', 'assessor', ['m1', 'm1']),
      ...on('Marc', 'director', ['m2']),
      { ...duty('Zoé', 'x', { match: 'm3' }), role: null },
    ];
    const swiss = unit('swiss', { m1: 'completed', m2: 'voided' }, ['m1', 'm2', 'm3']);
    expect(said(swiss, duties)).toEqual([
      ['m1', 'completed', true, ['director: Paul', 'assessor: Anna', 'assessor: Léo']],
      ['m3', 'scheduled', false, ['director: Paul']],
    ]);
  });

  it("a Pool's own row is on each of its bouts but where a bout has one of the role", () => {
    const duties = [duty('Paul', 'director', { pool: true }), ...on('Marc', 'director', ['m2'])];
    expect(said(unit('pool', {}, ['m1', 'm2']), duties)).toEqual([
      ['m1', 'scheduled', false, ['director: Paul']],
      ['m2', 'scheduled', false, ['director: Marc']],
    ]);
  });
});

describe('the other roles somebody leaves with a place', () => {
  const places = [slot(1, 'director', 'assessor'), slot(2, 'assessor', 'table')];
  const duties = [
    ...on('Marc', 'director', ['m1']),
    ...on('Paul', 'director', ['m2']),
    ...on('Anna', 'assessor', BOUTS),
  ];
  const left = (slotIndex: number, role: string, ...people: string[]) =>
    otherRolesHeld(unit(), places, duties, { slotIndex, role, people });

  it('are those they hold the place in, but the one that is taken', () => {
    expect(left(1, 'assessor', 'Marc', 'Paul')).toEqual(['director']);
    expect(left(1, 'director', 'Marc', 'Paul')).toEqual([]);
    expect(left(2, 'table', 'Anna')).toEqual(['assessor']);
  });

  it('nobody replaced, a role of another place, or a place that is not there: none', () => {
    expect(left(1, 'assessor')).toEqual([]);
    // Anna is the assessor of the second place: taking the first one is not taking hers.
    expect(left(1, 'director', 'Marc', 'Anna')).toEqual([]);
    expect(left(9, 'director', 'Marc')).toEqual([]);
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
