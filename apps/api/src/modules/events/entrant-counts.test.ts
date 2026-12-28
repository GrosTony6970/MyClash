import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { entrantCountsOf, readEntrantCounts } from './entrant-counts';

/**
 * The one count of a Tournament's entrants (ruling 1347): the Event overview shows it against the
 * cap, and Suggest's estimate (S4, ruling 74) sizes a format not drawn yet with it.
 */
const registration = (tournament_id: string, status: string | null) => ({ tournament_id, status });

describe('entrantCountsOf', () => {
  it('active Registrations count; the waiting list apart; withdrawn and disqualified nowhere', () => {
    const counts = entrantCountsOf(
      [{ id: 't-1', entrant_kind: 'individual' }],
      [
        registration('t-1', 'registered'),
        registration('t-1', 'checked_in'),
        registration('t-1', null),
        registration('t-1', 'waitlist'),
        registration('t-1', 'withdrawn'),
        registration('t-1', 'disqualified'),
      ],
      [],
    );
    expect(counts.get('t-1')).toEqual({ entrants: 3, waitlisted: 1 });
  });

  it('a team Tournament counts its teams still in, not its Registrations', () => {
    const counts = entrantCountsOf(
      [
        { id: 't-team', entrant_kind: 'team' },
        { id: 't-none', entrant_kind: 'individual' },
      ],
      [registration('t-team', 'registered')],
      [{ tournament_id: 't-team' }, { tournament_id: 't-team' }],
    );
    expect(counts.get('t-team')).toEqual({ entrants: 2, waitlisted: 0 });
    expect(counts.get('t-none')).toEqual({ entrants: 0, waitlisted: 0 });
  });
});

describe('readEntrantCounts', () => {
  it('reads the Registrations and the teams still in, as the overview does', async () => {
    const db = mockSupabase({
      registrations: { rows: [{ tournament_id: 't-1', person_id: 'p1', status: 'registered' }] },
      teams: { rows: [{ tournament_id: 't-2' }] },
    });
    const tournaments = [
      { id: 't-1', entrant_kind: 'individual' as const },
      { id: 't-2', entrant_kind: 'team' as const },
    ];

    const counts = await readEntrantCounts(db.service as never, tournaments);

    expect([...counts]).toEqual([
      ['t-1', 1],
      ['t-2', 1],
    ]);
    expect(selectsFor(db.from, 'registrations')).toEqual(['id, tournament_id, person_id, status']);
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual([['tournament_id', ['t-1', 't-2']]]);
    expect(selectsFor(db.from, 'teams')).toEqual(['tournament_id']);
    expect(filtersFor(db.from, 'teams', 'in')).toEqual([['tournament_id', ['t-2']]]);
    expect(filtersFor(db.from, 'teams', 'is')).toEqual([['out_status', null]]);
  });
});
