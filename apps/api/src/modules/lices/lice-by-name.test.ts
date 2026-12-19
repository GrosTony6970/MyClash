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
    expect(pisteByName(LYON, 'Piste', 'Lyon Open')).toEqual({
      refusal:
        'No piste "Piste" at Lyon Open; its pistes are: Piste 1 (Gymnase Jean Moulin), ' +
        'piste 1 (no venue), Piste 2, Arène.',
    });
  });

  it('asks which one by venue when two pistes share a name', () => {
    expect(pisteByName(LYON, 'Piste 1', 'Lyon Open')).toEqual({
      refusal:
        'Several pistes at Lyon Open are "Piste 1": say which one, Piste 1 (Gymnase Jean ' +
        'Moulin) or piste 1 (no venue).',
    });
  });

  it('finds each of them by its name with its venue', () => {
    expect(pisteByName(LYON, 'Piste 1 (Gymnase Jean Moulin)', 'Lyon Open')).toBe(P1_GYM);
    expect(pisteByName(LYON, 'piste 1 (no venue)', 'Lyon Open')).toBe(P1_NONE);
  });

  it('names the limit when two of one name share a venue', () => {
    const twin: EventPiste = { ...P1_GYM, id: 'p1-gym-2' };
    expect(pisteByName([...LYON, twin], 'Piste 1 (Gymnase Jean Moulin)', 'Lyon Open')).toEqual({
      refusal:
        'Several pistes at Lyon Open are "Piste 1 (Gymnase Jean Moulin)": MyClash cannot tell ' +
        'them apart.',
    });
  });

  it('labels a piste with its venue only when another shares its name', () => {
    expect(pisteLabel(P2, LYON)).toBe('Piste 2');
    expect(pisteLabel(P1_GYM, LYON)).toBe('Piste 1 (Gymnase Jean Moulin)');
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
    expect(filtersFor(db.from, 'lices', 'order')).toEqual([['sort_order', { ascending: true }]]);
  });
});
