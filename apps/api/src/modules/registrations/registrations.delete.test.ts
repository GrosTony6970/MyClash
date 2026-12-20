import { ConflictException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { RegistrationsService } from './registrations.service';

/**
 * Removing a Fighter who has bouts is refused in words (ruling 1051).
 *
 * Marc unticks the Longsword Open on Anna's card. Anna has two Pool bouts. Until now the delete
 * met the bouts' keys at its commit (0237) and Marc read "The database refused this request". Now
 * MyClash looks first, and says what to do: "Unassign from" deletes her unplayed bouts, or she is
 * withdrawn. A bout made between the look and the delete meets the keys, and gets the same answer.
 */

const ANNA = 'reg-anna';
const TOURNAMENT = 'tournament-1';

const annaRow = {
  id: ANNA,
  tournament_id: TOURNAMENT,
  status: 'registered',
  waitlist_position: null,
};

function build(
  bouts: Array<Record<string, unknown>>,
  forfeits: Array<Record<string, unknown>> = [],
) {
  const supabase = mockSupabase({
    matches: { rows: bouts },
    match_forfeits: { rows: forfeits },
    registrations: { rows: [annaRow] },
  });
  const service = new RegistrationsService(
    supabase as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { supabase, service };
}

const refusal = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'deleted',
    (error: unknown) => error,
  );

describe('RegistrationsService.delete — a Fighter with bouts', () => {
  it('refuses with a 409 that names what to do, and deletes nothing', async () => {
    const { supabase, service } = build([
      { id: 'bout-1', red_registration_id: 'reg-ben', blue_registration_id: ANNA },
    ]);

    const refused = await refusal(service.delete(ANNA));

    expect(refused).toBeInstanceOf(ConflictException);
    const body = (refused as ConflictException).getResponse() as Record<string, string>;
    expect(body['code']).toBe('registration_has_bouts');
    expect(body['message']).toMatch(/Unassign from/);
    expect(body['message']).not.toContain(ANNA);
    expect(writesTo(supabase, 'registrations')).toEqual([]);
  });

  it('deletes a Fighter with no bout', async () => {
    const { supabase, service } = build([
      { id: 'bout-2', red_registration_id: 'reg-ben', blue_registration_id: 'reg-cleo' },
    ]);

    await service.delete(ANNA);

    const [write] = writesTo(supabase, 'registrations');
    expect(write?.op).toBe('delete');
    expect(write?.filters).toEqual([{ method: 'eq', args: ['id', ANNA] }]);
  });

  it('answers the same 409 when a bout made after the look refuses the delete (23503)', async () => {
    const { supabase, service } = build([]);
    const failed = failCall(supabase.from, {
      table: 'registrations',
      verb: 'delete',
      answer: { data: null, error: { code: '23503', message: 'violates foreign key' } },
    });

    const refused = await refusal(service.delete(ANNA));

    expect(failed()).toBe(true);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'registration_has_bouts',
    });
  });

  it('looks for one bout on either side, by the Registration', async () => {
    const { supabase, service } = build([]);

    await service.delete(ANNA);

    expect(selectsFor(supabase.from, 'matches')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'matches', 'or')).toEqual([
      [`red_registration_id.in.(${ANNA}),blue_registration_id.in.(${ANNA})`],
    ]);
    expect(filtersFor(supabase.from, 'matches', 'limit')).toEqual([[1]]);
  });
});

/**
 * Anna did not come. Her first bracket bout went to Cleo, a reserve: the bout names Cleo now, but
 * the forfeit still names Anna as the one who forfeited (0032). Her delete would meet the forfeit's
 * key at its commit; MyClash refuses it first, with a code of its own: "Unassign from" cannot
 * take her out either (its door refuses her the same way), so the sentence says to withdraw her.
 */
describe('RegistrationsService.delete — a Fighter a forfeit names', () => {
  const cleoBout = {
    id: 'bout-3',
    red_registration_id: 'reg-cleo',
    blue_registration_id: 'reg-ben',
  };

  it.each([
    [
      'the one who forfeited',
      { forfeiting_registration_id: ANNA, winner_registration_id: 'reg-ben' },
    ],
    ['the winner', { forfeiting_registration_id: 'reg-ben', winner_registration_id: ANNA }],
  ])('refuses with a 409 of its own when she is %s, and deletes nothing', async (_, names) => {
    const { supabase, service } = build([cleoBout], [{ id: 'forfeit-1', ...names }]);

    const refused = await refusal(service.delete(ANNA));

    expect(refused).toBeInstanceOf(ConflictException);
    const body = (refused as ConflictException).getResponse() as Record<string, string>;
    expect(body['code']).toBe('registration_in_forfeit');
    expect(body['message']).toBe(
      'This fighter is named in a forfeit in this tournament, which stays in the results. Withdraw them instead, if they are not out already.',
    );
    expect(writesTo(supabase, 'registrations')).toEqual([]);
  });

  it('says the forfeit when she also has a bout: "Unassign from" would refuse her', async () => {
    const annaBout = { id: 'bout-4', red_registration_id: ANNA, blue_registration_id: 'reg-ben' };
    const forfeit = {
      id: 'forfeit-1',
      forfeiting_registration_id: ANNA,
      winner_registration_id: 'reg-ben',
    };
    const { service } = build([annaBout], [forfeit]);

    const refused = await refusal(service.delete(ANNA));

    expect((refused as ConflictException).getResponse()).toMatchObject({
      code: 'registration_in_forfeit',
    });
  });

  it('deletes her when a forfeit names two others', async () => {
    const { supabase, service } = build(
      [cleoBout],
      [
        {
          id: 'forfeit-2',
          forfeiting_registration_id: 'reg-ben',
          winner_registration_id: 'reg-cleo',
        },
      ],
    );

    await service.delete(ANNA);

    expect(writesTo(supabase, 'registrations').map((write) => write.op)).toEqual(['delete']);
  });

  it('looks for one forfeit naming the Registration on either side', async () => {
    const { supabase, service } = build([]);

    await service.delete(ANNA);

    expect(selectsFor(supabase.from, 'match_forfeits')).toEqual(['id']);
    expect(filtersFor(supabase.from, 'match_forfeits', 'or')).toEqual([
      [`forfeiting_registration_id.eq.${ANNA},winner_registration_id.eq.${ANNA}`],
    ]);
    expect(filtersFor(supabase.from, 'match_forfeits', 'limit')).toEqual([[1]]);
  });
});
