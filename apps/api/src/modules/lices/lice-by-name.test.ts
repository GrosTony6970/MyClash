import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  EVENT_PISTES_SELECT,
  liceNameKey,
  pisteByName,
  pisteLabel,
  readEventPistes,
  type EventPiste,
} from './lice-by-name';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';

const BY_VENUE = { byVenue: true };

/**
 * The one owner of a piste by its name (slice S4, review M2, M3). The Lyon Open has Piste 1 twice,
 * made in MyClash: one in the Gymnase Jean Moulin, one with no venue; and Piste 2 and Arène.
 */

const GYM = 'Gymnase Jean Moulin';
const P1_GYM: EventPiste = { id: 'p1-gym', name: 'Piste 1', venue: GYM };
const P1_NONE: EventPiste = { id: 'p1-none', name: 'piste 1 ', venue: null };
const P2: EventPiste = { id: 'p2', name: 'Piste 2', venue: GYM };
const ARENE: EventPiste = { id: 'arene', name: 'Arène', venue: null };
const LYON = [P1_GYM, P1_NONE, P2, ARENE];

describe('liceNameKey', () => {
  it('ignores case, accents and the spaces around a name, never those inside it', () => {
    expect(liceNameKey('  ARENE ')).toBe(liceNameKey('Arène'));
    expect(liceNameKey('Piste 1')).not.toBe(liceNameKey('Piste1'));
  });
});

describe('pisteByName', () => {
  it('finds a piste by its whole name, case, accents and spaces ignored', () => {
    expect(pisteByName(LYON, ' arene ', 'Lyon Open')).toBe(ARENE);
    expect(pisteByName(LYON, 'PISTE 2', 'Lyon Open')).toBe(P2);
  });

  it('never by a part of a name: none lists the pistes as Claude may name them', () => {
    expect(pisteByName(LYON, 'Piste', 'Lyon Open', BY_VENUE)).toEqual({
      refusal:
        'No piste "Piste" at Lyon Open; its pistes are: Piste 1 (Gymnase Jean Moulin), ' +
        'piste 1 (no venue), Piste 2, Arène.',
    });
  });

  it('asks which one by venue when two pistes share a name', () => {
    expect(pisteByName(LYON, 'Piste 1', 'Lyon Open', BY_VENUE)).toEqual({
      refusal:
        'Several pistes at Lyon Open are "Piste 1": say which one, Piste 1 (Gymnase Jean ' +
        'Moulin) or piste 1 (no venue).',
    });
  });

  it('finds each of them by its name with its venue', () => {
    expect(pisteByName(LYON, 'Piste 1 (Gymnase Jean Moulin)', 'Lyon Open', BY_VENUE)).toBe(P1_GYM);
    expect(pisteByName(LYON, 'piste 1 (no venue)', 'Lyon Open', BY_VENUE)).toBe(P1_NONE);
  });

  it('names the limit when two of one name share a venue', () => {
    const twin: EventPiste = { ...P1_GYM, id: 'p1-gym-2' };
    const asked = 'Piste 1 (Gymnase Jean Moulin)';
    expect(pisteByName([...LYON, twin], asked, 'Lyon Open', BY_VENUE)).toEqual({
      refusal:
        'Several pistes at Lyon Open are "Piste 1 (Gymnase Jean Moulin)": MyClash cannot tell ' +
        'them apart.',
    });
  });

  // Review m-4: the schedule draft names a piste bare, so it never picks one by its venue.
  it('without byVenue, never picks one by venue nor lists the venues', () => {
    expect(pisteByName(LYON, 'Piste 1', 'Lyon Open')).toEqual({
      refusal: 'Several pistes at Lyon Open are "Piste 1": MyClash cannot tell them apart.',
    });
    expect(pisteByName(LYON, 'Piste 1 (Gymnase Jean Moulin)', 'Lyon Open')).toEqual({
      refusal:
        'No piste "Piste 1 (Gymnase Jean Moulin)" at Lyon Open; its pistes are: Piste 1, ' +
        'piste 1, Piste 2, Arène.',
    });
  });

  it('labels a piste with its venue only when another shares its name', () => {
    expect(pisteLabel(P2, LYON)).toBe('Piste 2');
    expect(pisteLabel(P1_GYM, LYON)).toBe('Piste 1 (Gymnase Jean Moulin)');
  });
});

/**
 * Review m-3: a stored name or venue that holds an id, made in MyClash's forms, is never shown, and
 * the person's own text is echoed only when it holds none.
 */
describe('pisteByName never words an id', () => {
  const ID = 'c0000000-0000-4000-8000-000000000001';
  const ODD: EventPiste = { id: 'odd', name: `Piste ${ID}`, venue: null };
  const ODD_VENUE: EventPiste = { id: 'p1-odd', name: 'Piste 1', venue: `Hall ${ID}` };

  it.each([[{}], [BY_VENUE]])('a stored name in the list of pistes (%o)', (options) => {
    const refusal = pisteByName([...LYON, ODD], 'Piste 9', 'Lyon Open', options);
    expect(JSON.stringify(refusal)).toContain('a piste with no readable name');
    expectNoRawIds(refusal);
  });

  it('a stored venue in the pistes to pick from', () => {
    const refusal = pisteByName([P1_GYM, ODD_VENUE], 'Piste 1', 'Lyon Open', BY_VENUE);
    expect(refusal).toEqual({
      refusal:
        'Several pistes at Lyon Open are "Piste 1": say which one, Piste 1 (Gymnase Jean ' +
        'Moulin) or Piste 1 (a venue with no readable name).',
    });
    expect(pisteLabel(ODD_VENUE, [P1_GYM, ODD_VENUE])).toBe(
      'Piste 1 (a venue with no readable name)',
    );
    expect(pisteLabel(ODD, [ODD])).toBeUndefined();
  });

  it('the asked text, when it holds an id', () => {
    const none = pisteByName(LYON, `Piste ${ID}`, 'Lyon Open', BY_VENUE);
    expect(none).toEqual({
      refusal:
        'No piste of that name at Lyon Open; its pistes are: Piste 1 (Gymnase Jean Moulin), ' +
        'piste 1 (no venue), Piste 2, Arène.',
    });
    // Two labels that read alike, as shown, tell nothing apart.
    const twins = [ODD, { ...ODD, id: 'odd-2', venue: GYM }];
    const several = pisteByName(twins, `PISTE ${ID}`, 'Lyon Open', BY_VENUE);
    expect(several).toEqual({
      refusal: 'Several pistes at Lyon Open have that name: MyClash cannot tell them apart.',
    });
  });

  // Ruling 1057: two venues whose names hold ids read alike, so the choice would name neither.
  it('two pistes of a name in two venues that read alike, as the limit', () => {
    const other: EventPiste = {
      ...ODD_VENUE,
      id: 'p1-odd-2',
      venue: `Hall ${ID.replace('1', '2')}`,
    };
    const refusal = pisteByName([ODD_VENUE, other], 'Piste 1', 'Lyon Open', BY_VENUE);
    expect(refusal).toEqual({
      refusal: 'Several pistes at Lyon Open are "Piste 1": MyClash cannot tell them apart.',
    });
  });

  it('still finds a piste the asked text names exactly', () => {
    expect(pisteByName([...LYON, ODD], `piste ${ID}`, 'Lyon Open')).toBe(ODD);
  });
});

describe('readEventPistes', () => {
  it("reads the Event's pistes only, in the board's order, each with its venue's name", async () => {
    const db = mockSupabase({
      lices: {
        rows: [
          { id: 'b', event_id: 'event-1', name: 'Piste 2', sort_order: 1, venues: [{ name: GYM }] },
          { id: 'a', event_id: 'event-1', name: 'Piste 1', sort_order: 0, venues: null },
          { id: 'c', event_id: 'event-2', name: 'Elsewhere', sort_order: 0, venues: null },
        ],
      },
    });

    expect(await readEventPistes(db.service as never, 'event-1')).toEqual([
      { id: 'a', name: 'Piste 1', venue: null },
      { id: 'b', name: 'Piste 2', venue: GYM },
    ]);
    expect(selectsFor(db.from, 'lices')).toEqual([EVENT_PISTES_SELECT]);
    expect(EVENT_PISTES_SELECT).toBe('id, name, venues(name)');
    expect(filtersFor(db.from, 'lices', 'eq')).toEqual([['event_id', 'event-1']]);
    // One order every read: pistes of one sort order are never read in two orders.
    expect(filtersFor(db.from, 'lices', 'order')).toEqual([
      ['sort_order', { ascending: true }],
      ['id', { ascending: true }],
    ]);
  });
});
