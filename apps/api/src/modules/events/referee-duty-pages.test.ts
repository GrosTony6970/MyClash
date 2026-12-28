/**
 * The readiness page asks which Pools and bouts have a referee, and the overview how many referees each
 * Tournament has. PostgREST can cut a read at 1000 rows and says nothing (`maxRows` here), and a Pool held
 * bout by bout has a row per bout and role: past the cut a staffed Pool read as one with no referee, and
 * a Tournament showed fewer referees than it has.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { EventsService } from './events.service';

beforeEach(quietFailedCalls);

const CUT = 1000;
const id4 = (n: number) => String(n).padStart(4, '0');
/** 1,200 duties on as many bouts; the last one is of the only referee of the Sabre. */
const DUTIES: SupabaseRow[] = Array.from({ length: 1200 }, (_, n) => ({
  id: `d-${id4(n)}`,
  event_id: 'event-1',
  scope_type: 'match',
  status: 'assigned',
  person_id: n === 1199 ? 'zoe' : `gp-${n % 3}`,
  pool_id: null,
  match_id: `m-${id4(n)}`,
}));
const ELSEWHERE = { ...DUTIES[0]!, id: 'x-1', event_id: 'event-2', person_id: 'far' };

interface Reads {
  getLiveRefereeAssignmentScopes(eventId: string): Promise<Array<{ match_id: string | null }>>;
  getMatchScheduleRowsForPhases(phaseIds: string[]): Promise<Array<{ id: string }>>;
  countTournamentRefereeAssignments(
    eventId: string,
    tournamentIds: string[],
  ): Promise<Map<string, number>>;
}
function world() {
  const db = mockSupabase({
    phases: {
      rows: [
        { id: 'ph-ls', tournament_id: 't-ls' },
        { id: 'ph-sabre', tournament_id: 't-sabre' },
      ],
    },
    pools: { rows: [] },
    matches: {
      rows: DUTIES.map(({ match_id }, n) => ({
        id: match_id,
        phase_id: n === 1199 ? 'ph-sabre' : 'ph-ls',
      })),
      maxRows: CUT,
    },
    referee_assignments: {
      rows: [...DUTIES, ELSEWHERE, { ...DUTIES[0]!, id: 'x-2', status: 'declined' }],
      maxRows: CUT,
    },
  });
  const args = [db, {}, {}, {}, undefined, {}] as unknown as ConstructorParameters<
    typeof EventsService
  >;
  return { db, reads: new EventsService(...args) as unknown as Reads };
}

describe('the referee duties of an Event, past the 1000-row cut', () => {
  it('the readiness page sees every live duty', async () => {
    const { db, reads } = world();
    const scopes = await reads.getLiveRefereeAssignmentScopes('event-1');
    expect(scopes).toHaveLength(1200);
    expect(scopes.map((scope) => scope.match_id)).toContain('m-1199');
    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(
      new Set(['id, pool_id, match_id, person_id, role']),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'eq')[0]).toEqual(['event_id', 'event-1']);
    expect(filtersFor(db.from, 'referee_assignments', 'in').slice(0, 2)).toEqual([
      ['scope_type', ['pool', 'match']],
      ['status', ['assigned', 'confirmed', 'pending']],
    ]);
  });

  it('and every bout, for a duty on a bout finds its Pool through it', async () => {
    const { db, reads } = world();
    const bouts = await reads.getMatchScheduleRowsForPhases(['ph-ls', 'ph-sabre']);
    expect(bouts).toHaveLength(1200);
    expect(bouts.map(({ id }) => id)).toContain('m-1199');
    expect(new Set(selectsFor(db.from, 'matches'))).toEqual(
      new Set(['id, phase_id, status, pool_id, lice_id, scheduled_at']),
    );
    expect(filtersFor(db.from, 'matches', 'in')[0]).toEqual(['phase_id', ['ph-ls', 'ph-sabre']]);
    await expect(reads.getMatchScheduleRowsForPhases([])).resolves.toEqual([]);

    failCall(db.from, { table: 'matches', verb: 'select' });
    await expect(reads.getMatchScheduleRowsForPhases(['ph-ls'])).rejects.toThrow(
      lostOf('the read of matches'),
    );
  });

  it('the overview counts the referees of each Tournament, each once', async () => {
    const { db, reads } = world();
    const counts = await reads.countTournamentRefereeAssignments('event-1', ['t-ls', 't-sabre']);
    expect(Object.fromEntries(counts)).toEqual({ 't-ls': 3, 't-sabre': 1 });
    expect(new Set(selectsFor(db.from, 'referee_assignments'))).toEqual(
      new Set(['id, person_id, pool_id, match_id']),
    );
    expect(filtersFor(db.from, 'referee_assignments', 'in')[0]).toEqual(['event_id', ['event-1']]);
  });

  it.each(['matches', 'referee_assignments'])('a failed read of %s is a fault', async (table) => {
    const { db, reads } = world();
    failCall(db.from, { table, verb: 'select' });
    await expect(reads.countTournamentRefereeAssignments('event-1', ['t-ls'])).rejects.toThrow(
      lostOf(`the read of ${table}`),
    );
  });
});
