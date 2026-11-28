import { describe, expect, it } from 'vitest';
import { MAX_CANDIDATES, rosterAddCandidates, type EventPerson } from './event-person-search';

/**
 * Who a picker of the Event's people offers (operator ruling 535). Léa Martin is one of the
 * Event's people; Paul Durand is already on the roster.
 */

const person = (id: string, givenName: string, familyName: string): EventPerson => ({
  id,
  givenName,
  familyName,
  clubLabel: null,
  globalPersonId: null,
});
const LEA = person('lea-row', 'Léa', 'Martin');
const PAUL = person('paul-row', 'Paul', 'Durand');
const PEOPLE = [LEA, PAUL, person('leo-row', 'Léo', 'Petit')];

describe('the people a picker offers', () => {
  it('finds a person by a name typed without accents, in any order', () => {
    expect(rosterAddCandidates(PEOPLE, new Set(), 'martin lea')).toEqual([LEA]);
  });

  it('offers nobody before anything is typed', () => {
    expect(rosterAddCandidates(PEOPLE, new Set(), '  ')).toEqual([]);
  });

  it('leaves out the people already on the roster, by their roster row', () => {
    expect(rosterAddCandidates(PEOPLE, new Set(['paul-row']), 'paul')).toEqual([]);
    // A linked entry carries the profile's id elsewhere: only the roster row hides a person.
    expect(rosterAddCandidates(PEOPLE, new Set(['paul-profile']), 'paul')).toEqual([PAUL]);
  });

  it(`offers at most ${MAX_CANDIDATES}`, () => {
    const many = Array.from({ length: 12 }, (_, i) => person(`p-${i}`, 'Anne', `Roux ${i}`));
    expect(rosterAddCandidates(many, new Set(), 'anne')).toHaveLength(MAX_CANDIDATES);
  });
});
