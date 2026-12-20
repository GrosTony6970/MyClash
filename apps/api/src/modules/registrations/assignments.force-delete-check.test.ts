/**
 * "May this Fighter be taken out, and what goes with them?", asked with no write (`checkOnly`, slice
 * S6). The story: Marie tells Claude "take Jean out of the Longsword Open". Claude first says that two
 * bouts not fought yet go with him. Nothing may be deleted before her yes.
 *
 * The assignment report is `assignments.service.test.ts`'s; it is stubbed here, as in
 * `assignments.force-delete-lock.test.ts`.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, queriedTables, writesTo } from '../../common/testing/supabase-chain';
import { AssignmentsService } from './assignments.service';

const JEAN = 'reg-jean';

function desk(options: {
  forfeits?: Record<string, unknown>[];
  locked?: boolean;
  fought?: boolean;
}) {
  const crew = {
    id: 'ra-1',
    event_id: 'event-1',
    status: 'confirmed',
    scope_type: 'match',
    match_id: 'm-1',
  };
  const supabase = mockSupabase({
    match_forfeits: { rows: options.forfeits ?? [] },
    registrations: {
      rows: [
        {
          id: JEAN,
          person_id: 'person-jean',
          tournament_id: 't-1',
          waitlist_position: 1,
          tournaments: { id: 't-1', name: 'LS', event_id: 'event-1' },
        },
      ],
    },
    matches: { data: null, error: null },
    referee_assignments: { rows: options.locked ? [crew] : [] },
  });
  const refreshPools = vi.fn();
  const service = new AssignmentsService(supabase as never, { refreshPools } as never);
  const bout = { matchId: 'm-0', label: 'LS-P1-M01', status: 'completed', reason: 'fighter' };
  vi.spyOn(service, 'getEventAssignments').mockResolvedValue({
    hasBlockingMatch: options.fought === true,
    blockingMatches: options.fought ? [bout] : [],
    matchesAsFighter: [{ matchId: 'm-1' }, { matchId: 'm-2' }],
    refereeAssignments: [],
  } as never);
  return { service, supabase, refreshPools };
}

describe('the check alone of a force delete', () => {
  it('answers the bouts it would delete, and writes nothing', async () => {
    const { service, supabase, refreshPools } = desk({});

    expect(await service.forceDeleteRegistration(JEAN, { checkOnly: true })).toEqual([
      'm-1',
      'm-2',
    ]);
    expect(supabase.writes).toEqual([]);
    expect(queriedTables(supabase.from)).not.toContain('matches');
    expect(refreshPools).not.toHaveBeenCalled();
    expect(service.getEventAssignments).toHaveBeenCalledExactlyOnceWith(
      'event-1',
      'person-jean',
      't-1',
    );
  });

  it('the delete itself answers the same bouts, gone', async () => {
    const { service, supabase } = desk({});
    expect(await service.forceDeleteRegistration(JEAN)).toEqual(['m-1', 'm-2']);
    expect(writesTo(supabase, 'matches').map((write) => write.op)).toEqual(['delete']);
    expect(writesTo(supabase, 'registrations').map((write) => write.op)).toEqual(['delete']);
  });

  it.each([
    [
      'a forfeit names him',
      { forfeits: [{ id: 'f-1', forfeiting_registration_id: JEAN }] },
      'registration_in_forfeit',
    ],
    ['one of his bouts was fought', { fought: true }, 'registration_has_started_bouts'],
    ['the referee board is locked', { locked: true }, 'referee_board_locked'],
  ])('refuses as the delete does when %s', async (_, options, code) => {
    for (const only of [{ checkOnly: true }, {}]) {
      const { service, supabase } = desk(options);
      const refused = await service.forceDeleteRegistration(JEAN, only).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(ConflictException);
      expect((refused as ConflictException).getResponse()).toMatchObject({ code });
      expect(supabase.writes).toEqual([]);
    }
  });
});
