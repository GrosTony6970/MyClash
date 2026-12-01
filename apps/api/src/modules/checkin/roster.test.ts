import { describe, expect, it } from 'vitest';
import type { NextMatch } from '@myclash/types/checkin-roster';
import { mapRosterRow, type ArrivalRow, type RosterPersonRow } from './roster';

function person(over: Partial<RosterPersonRow> & { id: string }): RosterPersonRow {
  return {
    given_name: 'Marie',
    family_name: 'Dubois',
    club_id: null,
    global_person_id: null,
    clubs: null,
    global_persons: null,
    ...over,
  };
}

function arrival(over: Partial<ArrivalRow> = {}): ArrivalRow {
  return {
    person_id: 'p1',
    state: 'present',
    via: 'search',
    marked_at: '2026-08-08T09:12:00.000Z',
    reversed_at: null,
    ...over,
  };
}

/** A desk row on Saturday 8 August, Paris clock, and no next bout unless one is named. */
const rowOf = (p: RosterPersonRow, a: ArrivalRow | null, next: NextMatch | null = null) =>
  mapRosterRow(p, a, next, { zone: 'Europe/Paris', day: '2026-08-08' });

describe('mapRosterRow', () => {
  it('derives arrived from state, not from the row existing', () => {
    // The undo path keeps the row (so the reversal has somewhere to record an
    // actor) and flips state to 'absent'. Treating "has a row" as "is here"
    // would make every undo invisible on the desk that just performed it.
    const row = rowOf(person({ id: 'p1' }), arrival({ state: 'absent' }));

    expect(row.arrived).toBe(false);
  });

  it('clears the arrival time and via when the arrival was undone', () => {
    // marked_at survives the undo in the table on purpose. Rendering it anyway
    // would put "arrived 09:12" beside an Absent state on the same row.
    const row = rowOf(
      person({ id: 'p1' }),
      arrival({ state: 'absent', reversed_at: '2026-08-08T09:15:00.000Z' }),
    );

    expect(row.arrivedAt).toBeNull();
    expect(row.via).toBeNull();
  });

  it('treats a person with no arrival row as absent', () => {
    const row = rowOf(person({ id: 'p1' }), null);

    expect(row.arrived).toBe(false);
    expect(row.arrivedAt).toBeNull();
  });

  it('takes the photo from global_persons, which is the only table that has one', () => {
    // Local `persons` has no photo_url column at all — the desk's confirm-the-
    // human affordance depends on the global identity link.
    const row = rowOf(
      person({ id: 'p1', global_persons: { photo_url: 'https://cdn/marie.jpg' } }),
      null,
    );

    expect(row.photoUrl).toBe('https://cdn/marie.jpg');
  });

  it('renders a club-less fighter without inventing a club', () => {
    const row = rowOf(person({ id: 'p1', clubs: null }), null);

    expect(row.clubName).toBeNull();
    expect(row.clubLogoUrl).toBeNull();
  });

  it('leaves next null unless a caller supplies one', () => {
    // The gear table and the QR overlay both take this default: neither shows a
    // schedule, and a gear account has no reason to receive one.
    expect(rowOf(person({ id: 'p1' }), null).next).toBeNull();
  });

  it('carries the next bout through when the desk supplies one', () => {
    const next = {
      scheduledAt: '2026-08-08T10:00:00.000Z',
      liceName: 'Lice 3',
      poolName: 'Pool A',
      tournamentName: 'Longsword Open',
      teamName: null,
    };

    expect(rowOf(person({ id: 'p1' }), null, next).next).toEqual(next);
  });
});

describe('arrivedToday: day 2 of an Event (ruling 547)', () => {
  /** Saturday 8 August on the Paris clock. */
  const SATURDAY = { zone: 'Europe/Paris', day: '2026-08-08' };
  const SUNDAY = { zone: 'Europe/Paris', day: '2026-08-09' };

  it('is true for an arrival marked today on the Event clock', () => {
    expect(mapRosterRow(person({ id: 'p1' }), arrival(), null, SATURDAY).arrivedToday).toBe(true);
  });

  it('is false on Sunday for Saturday’s arrival, which still reads arrived', () => {
    const row = mapRosterRow(person({ id: 'p1' }), arrival(), null, SUNDAY);

    expect(row.arrived).toBe(true);
    expect(row.arrivedToday).toBe(false);
  });

  it('reads the Event clock: 00:30 Sunday in Paris is Sunday, though 22:30 UTC Saturday', () => {
    const late = arrival({ marked_at: '2026-08-08T22:30:00.000Z' });

    expect(mapRosterRow(person({ id: 'p1' }), late, null, SUNDAY).arrivedToday).toBe(true);
  });

  it('is false for an undone arrival', () => {
    expect(
      mapRosterRow(person({ id: 'p1' }), arrival({ state: 'absent' }), null, SATURDAY).arrivedToday,
    ).toBe(false);
  });

  it('counts an arrival as today’s when the Event clock could not be read: no "Arrived today" for all', () => {
    expect(mapRosterRow(person({ id: 'p1' }), arrival(), null, null).arrivedToday).toBe(true);
  });
});
