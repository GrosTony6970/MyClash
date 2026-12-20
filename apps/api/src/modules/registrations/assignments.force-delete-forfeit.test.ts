/**
 * "Unassign from" a Fighter whom a forfeit names (ruling 1051).
 *
 * Anna did not come. Her first bracket bout went to Cleo, a reserve (0295): the bout names Cleo,
 * the forfeit still names Anna. Marc used "Unassign from", as the plain delete told him to. The
 * door deleted Anna's unplayed bouts, then her Registration's delete met the forfeit's key and
 * answered the database's generic refusal: half done, and no word of why. Now the door asks the
 * forfeits first and refuses before it deletes anything, with the sentence the plain delete says.
 *
 * The assignment report is `assignments.service.test.ts`'s; it is stubbed here, as in
 * `assignments.force-delete-lock.test.ts`.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { AssignmentsService } from './assignments.service';

const ANNA = 'reg-anna';
const IN_FORFEIT = {
  code: 'registration_in_forfeit',
  message:
    'This fighter is named in a forfeit in this tournament, which stays in the results. Withdraw them instead, if they are not out already.',
};
const HAS_BOUTS = {
  code: 'registration_has_bouts',
  message:
    'This fighter has bouts in this tournament. Use "Unassign from" the tournament in the participant list, which deletes the unplayed bouts, or withdraw the fighter.',
};

function makeService(forfeits: Record<string, unknown>[]) {
  const supabase = mockSupabase({
    match_forfeits: { rows: forfeits },
    registrations: {
      rows: [
        {
          id: ANNA,
          person_id: 'person-anna',
          tournament_id: 't-1',
          tournaments: { id: 't-1', name: 'LS', event_id: 'event-1' },
        },
      ],
    },
    matches: { data: null, error: null },
    referee_assignments: { rows: [] },
  });
  const service = new AssignmentsService(supabase as never, { refreshPools: vi.fn() } as never);
  // One unplayed bout of hers: the one the door deletes.
  vi.spyOn(service, 'getEventAssignments').mockResolvedValue({
    hasBlockingMatch: false,
    blockingMatches: [],
    matchesAsFighter: [{ matchId: 'm-1' }],
    refereeAssignments: [],
  } as never);
  return { service, supabase };
}

const refusal = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'deleted',
    (error: unknown) => error,
  );

describe('force-deleting a Registration a forfeit names', () => {
  it.each([
    ['the one who forfeited', { forfeiting_registration_id: ANNA, winner_registration_id: 'b' }],
    ['the winner', { forfeiting_registration_id: 'b', winner_registration_id: ANNA }],
  ])('refuses 409 when she is %s, before it deletes anything', async (_, names) => {
    const { service, supabase } = makeService([{ id: 'forfeit-1', ...names }]);

    const refused = await refusal(service.forceDeleteRegistration(ANNA));

    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(IN_FORFEIT);
    expect(supabase.writes).toEqual([]);
  });

  it('looks for one forfeit naming the Registration on either side', async () => {
    const { service, supabase } = makeService([]);

    await service.forceDeleteRegistration(ANNA);

    expect(selectsFor(supabase.from, 'match_forfeits')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'match_forfeits', 'or')).toEqual([
      [`forfeiting_registration_id.eq.${ANNA},winner_registration_id.eq.${ANNA}`],
    ]);
    expect(filtersFor(supabase.from, 'match_forfeits', 'limit')).toEqual([[1]]);
  });

  it('deletes her unplayed bouts and her Registration when a forfeit names two others', async () => {
    const others = { forfeiting_registration_id: 'b', winner_registration_id: 'c' };
    const { service, supabase } = makeService([{ id: 'forfeit-2', ...others }]);

    await service.forceDeleteRegistration(ANNA);

    expect(writesTo(supabase, 'matches').map((w) => w.op)).toEqual(['delete']);
    expect(writesTo(supabase, 'registrations').map((w) => w.op)).toEqual(['delete']);
  });

  it('answers the same 409 when a forfeit made after the look refuses the delete (23503)', async () => {
    const { service, supabase } = makeService([]);
    const failed = refuseByKey(supabase);
    // The second look (the one after the key's refusal) finds the forfeit made since.
    const looked = failCall(supabase.from, {
      table: 'match_forfeits',
      verb: 'select',
      nth: 2,
      answer: { data: [{ id: 'forfeit-new' }], error: null },
    });

    const refused = await refusal(service.forceDeleteRegistration(ANNA));

    expect(failed()).toBe(true);
    expect(looked()).toBe(true);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(IN_FORFEIT);
  });

  // Marc opened the window; meanwhile Cleo's organiser regenerated the bracket, which made Anna a
  // new bout. Its key refuses the delete too, and no forfeit names her: the bouts' refusal.
  it('answers the bouts’ 409 when a bout made after the look refuses the delete (23503)', async () => {
    const { service, supabase } = makeService([]);
    const failed = refuseByKey(supabase);

    const refused = await refusal(service.forceDeleteRegistration(ANNA));

    expect(failed()).toBe(true);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(HAS_BOUTS);
    // Asked twice: before any delete, and again after the key's refusal.
    expect(filtersFor(supabase.from, 'match_forfeits', 'or')).toEqual([
      [`forfeiting_registration_id.eq.${ANNA},winner_registration_id.eq.${ANNA}`],
      [`forfeiting_registration_id.eq.${ANNA},winner_registration_id.eq.${ANNA}`],
    ]);
  });
});

/** The Registration's delete meets a key (0237). */
function refuseByKey(supabase: ReturnType<typeof makeService>['supabase']) {
  return failCall(supabase.from, {
    table: 'registrations',
    verb: 'delete',
    answer: { data: null, error: { code: '23503', message: 'violates foreign key' } },
  });
}
