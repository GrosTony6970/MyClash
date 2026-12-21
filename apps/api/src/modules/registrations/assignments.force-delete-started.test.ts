/**
 * A bout that starts while its Fighter is being taken out is never deleted.
 *
 * Marc uses "Unassign from" on Anna, who has two bouts to fight. The door reads both as unplayed, then
 * her referee duties, her forfeits and the referee lock. Meanwhile the scorekeeper of piste 1 starts
 * her first bout. The delete named its bouts by id alone: the running bout went with its exchanges
 * (ON DELETE CASCADE). Now the delete spares it, and its key refuses the delete of her Registration.
 *
 * The assignment report is `assignments.service.test.ts`'s; it is stubbed here, as in
 * `assignments.force-delete-lock.test.ts`: it holds what was read before the bout started.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  supabaseChain,
  writesTo,
} from '../../common/testing/supabase-chain';
import { AssignmentsService, BLOCKING_MATCH_STATUSES } from './assignments.service';

const ANNA = 'reg-anna';
const ENTRY = {
  id: ANNA,
  person_id: 'person-anna',
  tournament_id: 't-1',
  tournaments: { id: 't-1', name: 'LS', event_id: 'event-1' },
  // The Event's delete filters on the embed's column, which a seeded row holds flat.
  'tournaments.event_id': 'event-1',
};
const KEY_REFUSED = {
  data: null,
  error: { code: '23503', message: 'violates foreign key constraint' },
};

/** Anna's two bouts as they are at the delete, each in its own Pool; `first` is the first's status. */
function makeService(first: string) {
  const supabase = mockSupabase(
    {
      match_forfeits: { rows: [] },
      registrations: { rows: [ENTRY] },
      matches: {
        rows: [
          { id: 'm-1', status: first, pool_id: 'pool-1', phases: { tournament_id: 't-1' } },
          { id: 'm-2', status: 'scheduled', pool_id: 'pool-2', phases: { tournament_id: 't-1' } },
        ],
      },
      referee_assignments: { rows: [] },
      team_slots: { rows: [] },
      persons: { data: null, error: null },
    },
    {
      release_person_team_rows: () => ({ data: null, error: null }),
      take_off_referees: () => ({ data: { said: 'done', gone: 1, stayed: 0 }, error: null }),
    },
  );
  /** The Pools of the bouts the delete handed back: the bouts that are gone. */
  const gone: unknown[] = [];
  const refreshPools = vi.fn(async (pools: unknown[]) => void gone.push(...pools));
  const service = new AssignmentsService(supabase as never, { refreshPools } as never);
  vi.spyOn(service, 'getEventAssignments').mockResolvedValue({
    hasBlockingMatch: false,
    blockingMatches: [],
    matchesAsFighter: [{ matchId: 'm-1' }, { matchId: 'm-2' }],
    refereeAssignments: [{ assignmentId: 'duty-1' }],
  } as never);

  // The key `matches.red_registration_id` (0001, 0237): a bout still there refuses her delete.
  const ask = supabase.from.getMockImplementation()!;
  supabase.from.mockImplementation((table) => {
    const chain = ask(table);
    if (table !== 'registrations') return chain;
    const remove = chain.delete.getMockImplementation()!;
    chain.delete.mockImplementation(() =>
      gone.length < 2 ? supabaseChain(KEY_REFUSED) : (remove() as unknown),
    );
    return chain;
  });
  return { service, supabase, gone };
}

type Door = (service: AssignmentsService) => Promise<unknown>;
const DOORS: Array<[string, Door]> = [
  ['"Unassign from"', (service) => service.forceDeleteRegistration(ANNA)],
  ['the delete from the Event', (s) => s.forceDeletePersonInEvent('person-anna', 'event-1')],
];

describe.each(DOORS)('%s, while a bout of hers starts', (_name, door) => {
  it.each([...BLOCKING_MATCH_STATUSES])('keeps the %s bout and refuses 409', async (status) => {
    const { service, supabase, gone } = makeService(status);

    const refused = await door(service).then(
      () => 'deleted',
      (error: unknown) => error,
    );

    // The bout not yet fought went already; hers that started stays, and so does she.
    expect(gone).toEqual(['pool-2']);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'registration_has_bouts',
    });
    expect(supabase.rpc.mock.calls.map(([name]) => name)).not.toContain('take_off_referees');
    expect(writesTo(supabase, 'persons')).toEqual([]);
  });

  it('sends the condition with the delete, and takes her out when no bout started', async () => {
    const { service, supabase, gone } = makeService('scheduled');

    await door(service);

    expect(gone).toEqual(['pool-1', 'pool-2']);
    expect(filtersFor(supabase.from, 'matches', 'in')).toEqual([['id', ['m-1', 'm-2']]]);
    expect(filtersFor(supabase.from, 'matches', 'not')).toEqual([
      ['status', 'in', '(running,paused,completed,forfeit,disqualified)'],
    ]);
  });
});
