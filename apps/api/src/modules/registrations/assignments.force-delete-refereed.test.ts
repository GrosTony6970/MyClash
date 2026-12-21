/**
 * Force-deleting a person who has refereed (ruling 1066). Paul directed Pool 1 on Saturday morning, by one
 * duty on the whole Pool: the delete read his bout duties only, so it went through, and the bouts he
 * refereed lost their referee and he his pay. It refuses now, before anything goes.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { filtersFor, mockSupabase } from '../../common/testing/supabase-chain';
import { AssignmentsService } from './assignments.service';

function makeService(status: string, globalPersonId: string | null = 'gp-paul') {
  const supabase = mockSupabase(
    {
      persons: { rows: [{ id: 'person-paul', global_person_id: globalPersonId }] },
      referee_assignments: {
        rows: [
          {
            id: 'duty-1',
            event_id: 'event-1',
            person_id: 'gp-paul',
            scope_type: 'pool',
            pool_id: 'pool-1',
            match_id: null,
            role: 'table',
            status: 'assigned',
          },
        ],
      },
      matches: { rows: [{ id: 'm-1', pool_id: 'pool-1', status }] },
      registrations: { rows: [] },
    },
    {
      release_person_team_rows: () => ({ data: null, error: null }),
      take_off_referees: () => ({ data: { said: 'done', gone: 1, stayed: 0 }, error: null }),
    },
  );
  const service = new AssignmentsService(supabase as never, { refreshPools: vi.fn() } as never);
  vi.spyOn(service, 'getEventAssignments').mockResolvedValue({
    hasBlockingMatch: false,
    blockingMatches: [],
    matchesAsFighter: [],
    refereeAssignments: [{ assignmentId: 'duty-1' }],
  } as never);
  return { supabase, remove: () => service.forceDeletePersonInEvent('person-paul', 'event-1') };
}

describe('force-deleting a person who has refereed', () => {
  it('refuses once a bout of his Pool has started, and nothing goes', async () => {
    const { supabase, remove } = makeService('completed');
    const error = await remove().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toMatchObject({
      code: 'referee_has_refereed',
    });
    expect(supabase.writes).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
    // A duty carries the Global Person, never the Event's own id of him.
    expect(filtersFor(supabase.from, 'referee_assignments', 'eq')).toContainEqual([
      'person_id',
      'gp-paul',
    ]);
  });

  it.each([
    ['his Pool waits', 'scheduled', 'gp-paul'],
    ['he has no profile, so no duty', 'completed', null],
  ])('goes through when %s', async (_what, status, globalPersonId) => {
    const { supabase, remove } = makeService(status, globalPersonId);
    await remove();
    expect(supabase.writes.map((write) => [write.table, write.op])).toEqual([
      ['persons', 'delete'],
    ]);
  });
});
