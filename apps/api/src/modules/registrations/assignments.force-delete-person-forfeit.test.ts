/**
 * Deleting a person from the whole Event when a forfeit names one of her Registrations (ruling
 * 1051).
 *
 * Anna is entered in the Longsword Open and the Sabre Open. She did not come to her first Sabre
 * bracket bout, and a forfeit names her. Marc deleted her from the Event. The door emptied her team
 * seats, deleted her unplayed bouts, then the Registrations' delete met the forfeit's key and
 * answered the database's generic refusal: half done, and no word of why. Now the door asks the
 * forfeits of every Registration first and refuses before it deletes anything.
 *
 * The assignment report is `assignments.service.test.ts`'s; it is stubbed here, as in
 * `assignments.force-delete-lock.test.ts`.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { AssignmentsService } from './assignments.service';

const LONGSWORD = 'reg-anna-ls';
const SABRE = 'reg-anna-sabre';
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

const entry = (id: string, tournamentId: string) => ({
  id,
  person_id: 'person-anna',
  tournament_id: tournamentId,
  tournaments: { id: tournamentId, name: tournamentId, event_id: 'event-1' },
});

function makeService(forfeits: Record<string, unknown>[]) {
  const supabase = mockSupabase(
    {
      match_forfeits: { rows: forfeits },
      // Canned: the read filters on its embed (`tournaments.event_id`), which a seeded table
      // does not model.
      registrations: { data: [entry(LONGSWORD, 't-ls'), entry(SABRE, 't-sabre')], error: null },
      matches: { data: null, error: null },
      persons: { data: null, error: null },
      referee_assignments: { rows: [] },
      team_slots: { rows: [] },
    },
    { release_person_team_rows: () => ({ data: null, error: null }) },
  );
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

/** The forfeit read's filter for one Registration (`assertNotInForfeit`). */
const forfeitOf = (id: string) => [
  `forfeiting_registration_id.eq.${id},winner_registration_id.eq.${id}`,
];

/** The Registrations' delete meets a key (0237). */
function refuseByKey(supabase: ReturnType<typeof makeService>['supabase']) {
  return failCall(supabase.from, {
    table: 'registrations',
    verb: 'delete',
    answer: { data: null, error: { code: '23503', message: 'violates foreign key' } },
  });
}

describe('deleting a person from the Event when a forfeit names one of her Registrations', () => {
  it('refuses 409 before it empties a seat or deletes a bout or a Registration', async () => {
    const { service, supabase } = makeService([
      { id: 'forfeit-1', forfeiting_registration_id: SABRE, winner_registration_id: 'b' },
    ]);

    const refused = await refusal(service.forceDeletePersonInEvent('person-anna', 'event-1'));

    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(IN_FORFEIT);
    expect(supabase.writes).toEqual([]);
    // Her seats empty through a database function: not called either.
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('refuses 409 a bout of hers that started, before it empties a seat or deletes anything', async () => {
    const { service, supabase } = makeService([]);
    vi.mocked(service.getEventAssignments).mockResolvedValue({
      hasBlockingMatch: true,
      blockingMatches: [
        { matchId: 'm-1', label: 'SB-P1-M01', status: 'running', reason: 'fighter' },
      ],
      matchesAsFighter: [{ matchId: 'm-1' }, { matchId: 'm-2' }],
      refereeAssignments: [],
    } as never);

    const refused = await refusal(service.forceDeletePersonInEvent('person-anna', 'event-1'));

    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'registration_has_started_bouts',
    });
    expect(supabase.writes).toEqual([]);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('asks the forfeits of each of her Registrations, then deletes when none names her', async () => {
    const { service, supabase } = makeService([]);

    await service.forceDeletePersonInEvent('person-anna', 'event-1');

    expect(filtersFor(supabase.from, 'match_forfeits', 'or')).toEqual([
      forfeitOf(LONGSWORD),
      forfeitOf(SABRE),
    ]);
    expect(writesTo(supabase, 'registrations').map((w) => w.op)).toEqual(['delete']);
    expect(writesTo(supabase, 'persons').map((w) => w.op)).toEqual(['delete']);
  });

  it('answers the forfeit’s 409 when one made after the look refuses the delete (23503)', async () => {
    const { service, supabase } = makeService([]);
    const failed = refuseByKey(supabase);
    // The third look (the first after the key's refusal) finds the forfeit made since.
    const looked = failCall(supabase.from, {
      table: 'match_forfeits',
      verb: 'select',
      nth: 3,
      answer: { data: [{ id: 'forfeit-new' }], error: null },
    });

    const refused = await refusal(service.forceDeletePersonInEvent('person-anna', 'event-1'));

    expect(failed()).toBe(true);
    expect(looked()).toBe(true);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(IN_FORFEIT);
  });

  it('answers the bouts’ 409 when a bout made after the look refuses the delete (23503)', async () => {
    const { service, supabase } = makeService([]);
    const failed = refuseByKey(supabase);

    const refused = await refusal(service.forceDeletePersonInEvent('person-anna', 'event-1'));

    expect(failed()).toBe(true);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual(HAS_BOUTS);
    // Asked before any delete, and again after the key's refusal.
    expect(filtersFor(supabase.from, 'match_forfeits', 'or')).toEqual([
      forfeitOf(LONGSWORD),
      forfeitOf(SABRE),
      forfeitOf(LONGSWORD),
      forfeitOf(SABRE),
    ]);
    expect(writesTo(supabase, 'persons')).toEqual([]);
  });
});
