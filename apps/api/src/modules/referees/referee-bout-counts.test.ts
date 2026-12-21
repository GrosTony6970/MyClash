/**
 * The number of bouts beside each referee of the list (rulings 141, 1069): the pay's and the statistics'
 * own answer to "who referees this bout", over the fought bouts and those to come.
 *
 * Pool 3 has ten bouts, and Paul directs the whole of it. Marc took three of them, and one is voided:
 * Paul has six, not ten.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { QualificationsService } from './qualifications.service';
import { boutCountsByReferee } from './referee-bout-counts';

beforeEach(quietFailedCalls);

const OPEN = { id: 't-open', name: 'Open Longsword' };
const SABRE = { id: 't-sabre', name: 'Sabre' };
const bout = (id: string, tournament: typeof OPEN, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  pool_id: null,
  lice_id: null,
  status: 'scheduled',
  phases: { tournaments: tournament },
  ...over,
});
const POOL_3 = Array.from({ length: 10 }, (_, n) =>
  bout(`p3-${n + 1}`, OPEN, {
    pool_id: 'pool-3',
    status: n === 9 ? 'voided' : n < 4 ? 'completed' : 'scheduled',
  }),
);
const duty = (id: string, personId: string, role: string, on: SupabaseRow): SupabaseRow => ({
  id,
  event_id: 'event-1',
  person_id: personId,
  role,
  scope_type: 'pool_id' in on ? 'pool' : 'match',
  pool_id: null,
  match_id: null,
  lice_id: null,
  ...on,
});
const DUTIES = [
  duty('d-1', 'paul', 'director', { pool_id: 'pool-3' }),
  ...['p3-1', 'p3-5', 'p3-6'].map((match_id) =>
    duty(`d-${match_id}`, 'marc', 'director', { match_id }),
  ),
  // At the table of a bout he directs too: one bout.
  duty('d-2', 'paul', 'table', { match_id: 'p3-2' }),
  // The final of another Tournament: PostgREST may hand a to-one embed as an array.
  duty('d-3', 'paul', 'table', { match_id: 'final' }),
  // Another Event's.
  duty('d-9', 'paul', 'director', { match_id: 'elsewhere', event_id: 'event-2' }),
];
const world = (more: SupabaseRow[] = []) =>
  mockSupabase({
    matches: {
      rows: [
        ...POOL_3,
        { ...bout('final', SABRE), phases: [{ tournaments: [SABRE] }] },
        bout('elsewhere', OPEN),
      ],
      maxRows: 3,
    },
    referee_assignments: { rows: [...DUTIES, ...more], maxRows: READ_PAGE },
  });

const PAULS = [
  { tournamentId: 't-open', tournamentName: 'Open Longsword', matchCount: 6 },
  { tournamentId: 't-sabre', tournamentName: 'Sabre', matchCount: 1 },
];

describe('the bouts of each referee of an Event', () => {
  it('are those they referee: none that somebody else took, none voided, one for two roles', async () => {
    // Past PostgREST's cut of 1000 rows: another referee's, in a Pool without a bout.
    const others = Array.from({ length: READ_PAGE }, (_, n) =>
      duty(`a-${String(n).padStart(4, '0')}`, 'zoe', 'table', { pool_id: 'pool-9' }),
    );
    const db = world(others);
    const counts = await boutCountsByReferee(db.service as never, 'event-1');
    expect(Object.fromEntries(counts)).toEqual({
      paul: PAULS,
      marc: [{ tournamentId: 't-open', tournamentName: 'Open Longsword', matchCount: 3 }],
    });
    expect(new Set(selectsFor(db.from, 'matches'))).toEqual(
      new Set(['id, pool_id, lice_id, phases!inner(tournaments!inner(id, name))']),
    );
    expect(filtersFor(db.from, 'matches', 'neq')[0]).toEqual(['status', 'voided']);
    expect(filtersFor(db.from, 'referee_assignments', 'in')[0]).toEqual(['event_id', ['event-1']]);
  });

  it('a failed read throws: no referee is said to have fewer bouts', async () => {
    const db = world();
    failCall(db.from, { table: 'matches', verb: 'select' });
    await expect(boutCountsByReferee(db.service as never, 'event-1')).rejects.toThrow(
      lostOf('the read of matches'),
    );
  });

  /** The referee list of the Event, over the two doubles. */
  function listOf() {
    const counted = world();
    const list = mockSupabase({
      events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
      event_referees: {
        rows: ['paul', 'nina'].map((person_id) => ({ event_id: 'event-1', person_id })),
      },
      referee_qualifications: { rows: [] },
      global_persons: { rows: [{ id: 'paul', display_name: 'Paul Petit', club_id: 'c-lyon' }] },
      clubs: { rows: [{ id: 'c-lyon', name: 'Lyon AMHE' }] },
      event_referee_tournaments: { rows: [] },
      event_referee_days: { rows: [] },
    });
    const from = (table: string) =>
      (table === 'matches' || table === 'referee_assignments' ? counted : list).from(table);
    const service = new QualificationsService(
      { service: { from } } as never,
      { assertOrgRole: vi.fn() } as never,
    );
    return { list, read: () => service.listEventReferees('event-1', 'marie') };
  }

  it.each(['global_persons', 'clubs'])(
    'a failed read of %s is a fault: no referee is listed without a name or a club they have',
    async (table) => {
      const { list, read } = listOf();
      failCall(list.from, { table, verb: 'select' });
      await expect(read()).rejects.toThrow(lostOf(`the read of ${table}`));
    },
  );

  it('are the numbers of the referee list, with their sum', async () => {
    const rows = await listOf().read();
    expect(rows[0]).toMatchObject({ displayName: 'Paul Petit', clubLabel: 'Lyon AMHE' });
    expect(rows.map((r) => [r.personId, r.totalMatchCount, r.assignments])).toEqual([
      ['paul', 7, PAULS],
      ['nina', 0, []],
    ]);
  });
});
