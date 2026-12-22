/**
 * An erasure deletes the ratings frozen when the erased Person was named on a team (0304, Call 31;
 * the reason of ruling 1260: the number names her on another public site). Both doors do it, an
 * account deletion and an anonymisation, for every roster row they reach, as they delete the
 * device sessions of those rows (`ERASED_PERSON_ROWS`).
 *
 * The story: Léa's claimed row is on Lyon, rated longsword 1490 when she was named. A second row,
 * linked to her profile and carrying her verified address, is on Paris. Paul's row is on Lyon too.
 */
import { describe, expect, it } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import type { SupabaseRow } from '../../common/testing/supabase-chain';
import { PERSONAL, liveErasure, type Call } from './erasure-live.fixtures';

const LEA = 'u-lea';
const GP_LEA = 'gp-lea';

const row = (id: string, over: SupabaseRow): SupabaseRow => ({
  id,
  given_name: 'Léa',
  family_name: 'Roux',
  club_id: 'club-lyon',
  global_person_id: null,
  claimed_by_user_id: null,
  claim_status: over['claimed_by_user_id'] ? 'claimed' : 'unclaimed',
  ...PERSONAL,
  ...over,
});

const rating = (id: string, person: string, team: string): SupabaseRow => ({
  id,
  team_id: team,
  person_id: person,
  weapon: 'longsword',
  rating: 1490,
});

function world(after?: (call: Call, persons: SupabaseRow[]) => void) {
  const persons = [
    row('claimed', { global_person_id: GP_LEA, claimed_by_user_id: LEA }),
    row('linked', { global_person_id: GP_LEA, email: 'LEA@Example.test' }),
    row('paul', { given_name: 'Paul', email: 'paul@example.test' }),
  ];
  const global_persons = [{ id: GP_LEA, claimed_by_user_id: LEA, merged_into_id: null }];
  const ratings = [
    rating('tmr-claimed', 'claimed', 'tm-lyon'),
    rating('tmr-linked', 'linked', 'tm-paris'),
    rating('tmr-paul', 'paul', 'tm-lyon'),
  ];
  const erasure = liveErasure(
    { global_persons, persons, others: { team_member_ratings: ratings } },
    (call) => after?.(call, persons),
  );
  return { ...erasure, persons };
}

type Db = ReturnType<typeof world>['db'];

/** The Person ids each delete of the frozen ratings named, in call order. */
const ratingDeletes = (db: Db) =>
  db.writes
    .filter((write) => write.table === 'team_member_ratings')
    .map((write) => [write.op, write.filters.map((filter) => filter.args)]);

describe('an erasure deletes the frozen team ratings of the rows it reaches (Call 31)', () => {
  it("Léa's account deletion deletes the ratings of her rows, counted, before her address goes", async () => {
    const { service, db } = world();
    const counts = await service.redactSubject(LEA);

    expect(ratingDeletes(db)).toEqual([['delete', [['person_id', ['claimed', 'linked']]]]]);
    expect(counts['team_member_ratings']).toBe(2);
    // A linked row is found by its address: what goes by the row goes first, so a retry finds it.
    const ratings = db.writes.findIndex((write) => write.table === 'team_member_ratings');
    const address = db.writes.findIndex(
      (write) =>
        write.table === 'persons' &&
        write.op === 'update' &&
        JSON.stringify(write.row) === JSON.stringify({ email: null, hema_ratings_id: null }),
    );
    expect(ratings).toBeGreaterThanOrEqual(0);
    expect(address).toBeGreaterThan(ratings);
  });

  it('an anonymisation of her profile deletes the ratings of the rows linked to it', async () => {
    const { service, db } = world();
    const { counts } = await service.anonymiseGlobalPerson(GP_LEA);

    expect(ratingDeletes(db)).toEqual([['delete', [['person_id', ['claimed', 'linked']]]]]);
    expect(counts['team_member_ratings']).toBe(2);
  });

  it('a row only the last write reaches loses its rating too', async () => {
    const { service, db } = world((call, persons) => {
      if (call.table === 'push_subscriptions')
        persons.push(row('last', { claimed_by_user_id: LEA, claim_status: 'claimed' }));
    });
    await service.redactSubject(LEA);

    expect(ratingDeletes(db).at(-1)).toEqual(['delete', [['person_id', ['last']]]]);
  });

  it('a failed delete of the ratings stops it, and a retry finds the linked row again', async () => {
    const { service, db, persons } = world();
    failCall(db.from, { table: 'team_member_ratings', verb: 'delete' });
    await expect(service.redactSubject(LEA)).rejects.toThrow('delete team_member_ratings');
    expect(persons.find((person) => person['id'] === 'linked')!['email']).toBe('LEA@Example.test');

    await service.redactSubject(LEA);
    expect(ratingDeletes(db).at(-1)).toEqual(['delete', [['person_id', ['claimed', 'linked']]]]);
  });
});
