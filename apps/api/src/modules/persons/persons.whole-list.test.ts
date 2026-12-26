/**
 * The roster page lists everybody on the Event, by family name, then given name. PostgREST can cut one
 * read at 1000 rows and says nothing: the page showed the first 1000 people only.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { PERSON_SELECT, PERSON_SELECT_WITHOUT_CONTACT } from './person-select';
import { PersonsService } from './persons.service';

const onRoster = (id: string, given: string, family: string, event = 'ev-big') => ({
  id,
  event_id: event,
  given_name: given,
  family_name: family,
  clubs: null,
});

/** The ids sort against the names, and one read is cut after two people. */
const ROSTER = [
  onRoster('p-1', 'Zoé', 'Petit'),
  onRoster('p-2', 'Anna', 'Petit'),
  onRoster('p-3', 'Tom', 'Roux'),
  onRoster('p-4', 'Léa', 'Étienne'),
  onRoster('p-5', 'Paul', 'Faure'),
  onRoster('p-6', 'Marc', 'Blanc', 'ev-other'),
];

function atBigEvent() {
  const db = mockSupabase({ persons: { rows: ROSTER, maxRows: 2 } });
  const service = new PersonsService(db as never, {} as never, {} as never, {} as never);
  return { db, service };
}

afterEach(() => vi.restoreAllMocks());

describe('the roster of an Event', () => {
  it('lists the people past the cut of one read, by family name then given name', async () => {
    const people = await atBigEvent().service.listPersons('ev-big', true);
    expect(people.map(({ givenName, familyName }) => `${givenName} ${familyName}`)).toEqual([
      'Léa Étienne',
      'Paul Faure',
      'Anna Petit',
      'Zoé Petit',
      'Tom Roux',
    ]);
  });

  it.each([
    [true, PERSON_SELECT],
    [false, PERSON_SELECT_WITHOUT_CONTACT],
  ])('contact fields %s: each page of this Event by id', async (contact, columns) => {
    const { db, service } = atBigEvent();
    await service.listPersons('ev-big', contact);
    const pages = 4;
    expect(selectsFor(db.from, 'persons')).toEqual(Array(pages).fill(columns));
    expect(filtersFor(db.from, 'persons', 'in')).toEqual(
      Array(pages).fill(['event_id', ['ev-big']]),
    );
    expect(filtersFor(db.from, 'persons', 'order')).toEqual(Array(pages).fill(['id']));
    expect(filtersFor(db.from, 'persons', 'gt')).toEqual([
      ['id', 'p-2'],
      ['id', 'p-4'],
      ['id', 'p-5'],
    ]);
  });

  it('a page that failed is a fault, never a shorter list', async () => {
    quietFailedCalls();
    const { db, service } = atBigEvent();
    failCall(db.from, { table: 'persons', verb: 'select' });
    await expect(service.listPersons('ev-big', true)).rejects.toThrow(
      lostOf('the read of persons'),
    );
  });
});
