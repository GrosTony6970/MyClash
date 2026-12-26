/**
 * The referee board reads every duty and every Registration of the Event. PostgREST can cut a read at
 * 1000 rows and says nothing (`maxRows` here): a duty past the cut did not exist for the checker, so
 * its referee could be booked twice at one time (hard rule 8).
 */
import { describe, expect, it } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase } from '../../common/testing/supabase-chain';
import { AssignmentBoardService } from './assignment-board.service';

const id4 = (n: number) => String(n).padStart(4, '0');
const CUT = 1000;

interface Reads {
  listAssignments(eventId: string): Promise<Array<{ id: string }>>;
  listRegistrations(tournamentIds: string[]): Promise<Array<{ id: string }>>;
  listCandidates(eventId: string): Promise<Array<Record<string, unknown>>>;
}

const boardOver = (tables: Parameters<typeof mockSupabase>[0]) => {
  const supabase = mockSupabase(tables);
  const service = new AssignmentBoardService(supabase as never, {} as never, {} as never);
  return { supabase, reads: service as unknown as Reads };
};

describe('the names of the referees', () => {
  const TABLES = {
    event_referees: { rows: [{ event_id: 'event-1', person_id: 'paul', created_at: '1' }] },
    referee_qualifications: { rows: [] },
    global_persons: {
      rows: [{ id: 'paul', given_name: 'Paul', family_name: 'Roux', club_id: 'club-1' }],
    },
    clubs: { rows: [{ id: 'club-1', name: 'Salle Bleue' }] },
  };

  it('come with their club', async () => {
    const { reads } = boardOver(TABLES);
    await expect(reads.listCandidates('event-1')).resolves.toEqual([
      expect.objectContaining({ displayName: 'Paul Roux', clubLabel: 'Salle Bleue' }),
    ]);
  });

  it.each(['global_persons', 'clubs'])(
    'fail the board when %s cannot be read: never a plan with blank names',
    async (table) => {
      const { supabase, reads } = boardOver(TABLES);
      failCall(supabase.from, { table, verb: 'select' });
      await expect(reads.listCandidates('event-1')).rejects.toThrow(lostOf(`the read of ${table}`));
    },
  );
});

describe("the board's reads past the 1000-row cut", () => {
  it('reads all 1,200 duties of an Event, asked page after page by id', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({
      id: `ra-${id4(i)}`,
      event_id: 'event-1',
      scope_type: i % 2 ? 'pool' : 'match',
      person_id: 'gp-1',
    }));
    const { supabase, reads } = boardOver({ referee_assignments: { rows, maxRows: CUT } });

    const duties = await reads.listAssignments('event-1');

    expect(new Set(duties.map((row) => row.id)).size).toBe(1200);
    expect(
      filtersFor(supabase.from, 'referee_assignments', 'order').map(([column]) => column),
    ).toEqual(['id', 'id', 'id']);
  });

  it('reads all 1,200 Registrations of its Tournaments', async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({
      id: `reg-${id4(i)}`,
      tournament_id: i % 2 ? 't-1' : 't-2',
      status: 'registered',
      person_id: `p-${i}`,
      persons: { global_person_id: `gp-${i}` },
    }));
    const { reads } = boardOver({ registrations: { rows, maxRows: CUT } });

    const registrations = await reads.listRegistrations(['t-1', 't-2']);

    expect(new Set(registrations.map((row) => row.id)).size).toBe(1200);
  });

  it('fails the board when a page is refused, never a short list', async () => {
    const { reads } = boardOver({
      referee_assignments: { data: null, error: { message: 'statement timeout' } },
    });
    await expect(reads.listAssignments('event-1')).rejects.toThrow('referee_assignments');
  });
});
