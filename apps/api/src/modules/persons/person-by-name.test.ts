/**
 * Somebody of an Event by name (slice S6, ruling 1061.5). The story: Marie asks Claude to register
 * "Jean Martin". A part of a name names nobody, a club tells two of one name apart, and every problem
 * of a list is said at once.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import {
  peopleByName,
  personWords,
  readEventPeople,
  shownOf,
  type AskedPerson,
  type EventPerson,
} from './person-by-name';

const ID = '00000000-0000-4000-8000-000000000001';
const person = (id: string, given: string, family: string, club?: string): EventPerson => ({
  id,
  given_name: given,
  family_name: family,
  clubs: club ? { name: club } : null,
});
const JEAN = person('jean', 'Jean', 'Martin', 'Salle Test');
const DUPONT = person('dupont', 'Jean', 'Martin-Dupont');
const LEA = person('lea', 'Léa', 'Roux', 'Lyon AMHE');
const ROSTER = [JEAN, DUPONT, LEA];

const find = (asked: AskedPerson[], roster = ROSTER) => peopleByName(roster, asked, 'on Lyon Open');
/** The ids found, null for nobody, and the problems in words. */
const found = (asked: AskedPerson[], roster = ROSTER) => {
  const { people, problems: said } = find(asked, roster);
  const problems = said.map(({ words }) => words);
  expectNoRawIds(problems);
  expect(problems.join()).not.toContain('@');
  return { ids: people.map((one) => one?.id ?? null), problems };
};

afterEach(() => vi.restoreAllMocks());

describe('a person by name', () => {
  it.each(['Léa Roux', 'lea roux', 'ROUX Léa', '  Roux   LEA '])('finds %o', (name) => {
    expect(found([{ name }])).toEqual({ ids: ['lea'], problems: [] });
  });

  it('matches a name whole, never as a part of another', () => {
    expect(found([{ name: 'Jean Martin' }]).ids).toEqual(['jean']);
    expect(found([{ name: 'Jean' }, { name: 'Martin Dupont' }]).problems).toEqual([
      'Not on Lyon Open: Jean, Martin Dupont.',
    ]);
  });

  const TWO = [...ROSTER, person('jean-2', 'Jean', 'Martin', 'Lyon AMHE')];
  it('picks by club between two of one name, and asks which when none is given', () => {
    expect(found([{ name: 'Jean Martin', club: 'LYON amhe' }], TWO).ids).toEqual(['jean-2']);
    expect(found([{ name: 'Jean Martin' }], TWO)).toEqual({
      ids: [null],
      problems: ['Several people of one name on Lyon Open: Jean Martin (Salle Test or Lyon AMHE).'],
    });
    const noClub = [...ROSTER, person('jean-3', 'Jean', 'Martin')];
    expect(found([{ name: 'Jean Martin', club: 'no club' }], noClub).ids).toEqual(['jean-3']);
  });

  it('shows the club of somebody whose name another person of the Event has, and of nobody else', () => {
    const roster = [...TWO, person('jean-3', 'MARTIN', 'jean')];
    const asked = ['Lyon AMHE', 'no club'].map((club) => ({ name: 'Jean Martin', club }));
    const { people } = find([...asked, { name: 'Léa Roux' }], roster);
    expect(people).toEqual([
      { id: 'jean-2', name: 'Jean Martin', club: 'Lyon AMHE' },
      { id: 'jean-3', name: 'MARTIN jean', club: null },
      { id: 'lea', name: 'Léa Roux' },
    ]);
    expect(people.map((one) => personWords(one!))).toEqual([
      'Jean Martin (Lyon AMHE)',
      'MARTIN jean (no club)',
      'Léa Roux',
    ]);
    expect(personWords(people[0]!, 'withdrawn')).toBe('Jean Martin (Lyon AMHE, withdrawn)');
  });

  // The whole roster says whose name is shared; only some of it may be meant.
  it('looks among some of the roster only, and still says the club of a shared name', () => {
    const inside = ({ id }: EventPerson) => id === 'jean-2';
    const { people, problems } = peopleByName(
      TWO,
      [{ name: 'Jean Martin' }, { name: 'Léa Roux' }],
      'in Longsword Open',
      inside,
    );
    expect(people).toEqual([{ id: 'jean-2', name: 'Jean Martin', club: 'Lyon AMHE' }, null]);
    expect(problems).toEqual([{ kind: 'missing', words: 'Not in Longsword Open: Léa Roux.' }]);
  });

  it('says the kind of each problem, for its caller’s advice', () => {
    const { problems } = find([{ name: 'Nobody' }, { name: 'Jean Martin' }], TWO);
    expect(problems.map(({ kind }) => kind)).toEqual(['missing', 'several']);
  });

  it('an entry left out finds nobody and is no problem; the others keep their place in the list', () => {
    const { people, problems } = peopleByName(ROSTER, [null, { name: 'lea@example.com' }], 'on it');
    expect(people).toEqual([null, null]);
    expect(problems.map(({ words }) => words)).toEqual(['Not on it: person 2 of the list.']);
  });

  it('shows somebody by their id as the list shows them: with their club when they share a name', () => {
    expect(shownOf(ROSTER, 'lea')).toEqual({ name: 'Léa Roux' });
    expect(shownOf(TWO, 'jean')).toEqual({ name: 'Jean Martin', club: 'Salle Test' });
    expect(shownOf(ROSTER, 'nobody')).toBeNull();
    expect(shownOf([person('x', 'Tom', 'tom@example.com')], 'x')).toBeNull();
  });

  it('cannot tell two of one name in one club apart: that is done in MyClash', () => {
    const twins = [...TWO, person('jean-4', 'Jean', 'Martin', 'Salle  Test')];
    expect(found([{ name: 'Jean Martin', club: 'Salle Test' }], twins).problems).toEqual([
      'Several people of one name in one club on Lyon Open, whom MyClash cannot tell apart: ' +
        'Jean Martin (Salle  Test).',
    ]);
  });

  it('says the club somebody has when the list names another', () => {
    expect(found([{ name: 'Léa Roux', club: 'Salle Test' }]).problems).toEqual([
      'With another club on Lyon Open: Léa Roux (Lyon AMHE).',
    ]);
    // A dash is how a sheet writes "no club": it names none.
    expect(found([{ name: 'Léa Roux', club: '-' }]).ids).toEqual(['lea']);
  });

  it('never shows a name or a club that holds an id or an address, stored or asked', () => {
    const hidden = [
      person('h-1', 'Tom', 'tom@example.com'),
      person('h-2', 'Ana', 'Costa', `Club ${ID}`),
    ];
    const asked = [
      { name: 'tom tom example com' },
      { name: 'lea@example.com' },
      { name: `Léa ${ID}` },
      { name: 'Ana Costa', club: 'Salle Test' },
      { name: '...' },
    ];
    expect(found(asked, hidden)).toEqual({
      ids: [null, null, null, null, null],
      problems: [
        'Not on Lyon Open: person 2 of the list, person 3 of the list, ....',
        'With another club on Lyon Open: Ana Costa (a club whose name cannot be shown).',
        'MyClash cannot show the name or the club it has for tom tom example com.',
      ],
    });
  });

  // Alone of their name they are named without it; beside another, the words could not say which.
  it('cannot show a club that tells two of one name apart: a problem, and only then', () => {
    const ana = person('a-1', 'Ana', 'Costa', 'club@example.com');
    expect(found([{ name: 'Ana Costa' }], [ana]).ids).toEqual(['a-1']);
    const two = [ana, person('a-2', 'Ana', 'Costa', 'Salle Test')];
    const club = 'a club whose name cannot be shown';
    expect(found([{ name: 'Ana Costa', club }], two)).toEqual({
      ids: [null],
      problems: ['MyClash cannot show the name or the club it has for Ana Costa.'],
    });
  });
});

describe('the roster it is asked of', () => {
  it('is read whole, by id, of this Event only', async () => {
    const rows = [JEAN, LEA].map((one) => ({ ...one, event_id: 'event-1' }));
    const other = { ...DUPONT, event_id: 'event-2' };
    const { service, from } = mockSupabase({ persons: { rows: [...rows, other] } });
    const people = await readEventPeople(service as never, 'event-1');

    expect(people.map(({ id }) => id)).toEqual(['jean', 'lea']);
    expect(selectsFor(from, 'persons')[0]).toBe('id, given_name, family_name, clubs ( name )');
    expect(filtersFor(from, 'persons', 'eq')[0]).toEqual(['event_id', 'event-1']);
    expect(filtersFor(from, 'persons', 'order')[0]).toEqual(['id']);
    // The page after the two people says there are no more.
    expect(selectsFor(from, 'persons')).toHaveLength(2);
  });

  it('a page that cannot be read is a fault, never a shorter roster', async () => {
    quietFailedCalls();
    const { service, from } = mockSupabase({ persons: { rows: [] } });
    failCall(from, { table: 'persons', verb: 'select' });
    await expect(readEventPeople(service as never, 'event-1')).rejects.toThrow(
      lostOf('the read of persons'),
    );
  });
});
