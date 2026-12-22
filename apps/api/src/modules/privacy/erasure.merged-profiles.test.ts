/**
 * An erasure reaches the profiles merged into the erased one (operator ruling 1262).
 *
 * A merge keeps the merged-away profile whole: its email, birth date, photo. Erasing the survivor
 * left them there, and undoing the merge within 30 days made that profile public again.
 * `revert_fighter_merge` never writes `account_deleted_at` (`db-merge-probe.mjs` holds it on
 * Postgres), so a duplicate that carries it stays hidden after a revert: no change to the function.
 */
import { describe, expect, it } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { isReachable } from '../fighters/directory-predicate';
import {
  GLOBAL_PERSON_NULLED,
  PERSON_NULLED,
  nulls,
  pseudonymFor,
  slugFor,
} from './erasure-redaction';
import { PERSONAL, liveErasure, type Call } from './erasure-live.fixtures';

const LEA = 'u-lea';
const PAUL = 'u-paul';
const GP_LEA = 'gp-lea';

const profile = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  slug: `slug-of-${id}`,
  display_name: 'Léa Roux',
  given_name: 'Léa',
  family_name: 'Roux',
  claimed_by_user_id: null,
  merged_into_id: null,
  deleted_at: over['merged_into_id'] ? '2026-11-20T10:00:00Z' : null,
  account_deleted_at: null,
  fightbook_enabled: true,
  ...Object.fromEntries(GLOBAL_PERSON_NULLED.map((column) => [column, `her ${column}`])),
  ...over,
});

/** Two merges in a chain, and a profile Paul's account holds, with one below it. */
const PROFILES: Record<string, SupabaseRow> = {
  [GP_LEA]: { claimed_by_user_id: LEA },
  duplicate: { merged_into_id: GP_LEA },
  duplicateOfDuplicate: { merged_into_id: 'duplicate' },
  heldByPaul: { merged_into_id: GP_LEA, claimed_by_user_id: PAUL },
  belowPauls: { merged_into_id: 'heldByPaul' },
  stranger: {},
};
const onRoster = (id: string, profileId: string): SupabaseRow => ({
  id,
  global_person_id: profileId,
  claimed_by_user_id: null,
  claim_status: 'unclaimed',
  given_name: 'Léa',
  family_name: 'Roux',
  ...PERSONAL,
});

function world(after?: (call: Call, tables: { global_persons: SupabaseRow[] }) => void) {
  const global_persons = Object.entries(PROFILES).map(([id, over]) => profile(id, over));
  // An import may link a row to a profile that was merged away.
  const persons = Object.keys(PROFILES).map((id) => onRoster(`row of ${id}`, id));
  const erasure = liveErasure({ global_persons, persons }, (call) =>
    after?.(call, { global_persons }),
  );
  const at = (rows: SupabaseRow[], id: string) => rows.find((row) => row['id'] === id)!;
  return {
    ...erasure,
    global_persons,
    profileOf: (id: string) => at(global_persons, id),
    rowOf: (id: string) => at(persons, `row of ${id}`),
  };
}

const ERASED = { ...nulls(GLOBAL_PERSON_NULLED), account_deleted_at: expect.any(String) };
const REACHED = [GP_LEA, 'duplicate', 'duplicateOfDuplicate'];
const LEFT = ['heldByPaul', 'belowPauls', 'stranger'];

describe('the merged-away profiles an erasure reaches (ruling 1262)', () => {
  it.each(REACHED)('an account deletion erases %s, name and merge kept', async (id) => {
    const { service, profileOf, rowOf } = world();
    await service.redactSubject(LEA);

    expect(profileOf(id)).toEqual({
      ...profile(id, PROFILES[id]),
      ...ERASED,
      claimed_by_user_id: null,
      fightbook_enabled: false,
      updated_at: expect.any(String),
    });
    expect(rowOf(id)).toEqual({ ...onRoster(`row of ${id}`, id), ...nulls(PERSON_NULLED) });
  });

  // What hangs under a profile another account holds is that account's duplicate.
  it.each(LEFT)('an account deletion leaves %s alone', async (id) => {
    const { service, profileOf, rowOf } = world();
    await service.redactSubject(LEA);

    expect(profileOf(id)).toEqual(profile(id, PROFILES[id]));
    expect(rowOf(id)).toEqual(onRoster(`row of ${id}`, id));
  });

  it('the rows other people aimed at a duplicate, its Workshop lines and its FightBook rows go', async () => {
    const { service, db } = world();
    await service.redactSubject(LEA);

    const aimedAt = (table: string) =>
      db.writes.filter((w) => w.table === table).map((w) => w.filters.map((f) => f.args));
    expect(aimedAt('global_person_claim_tokens')[0]).toEqual([['global_person_id', REACHED]]);
    expect(aimedAt('workshop_instructors')).toEqual([[['global_person_id', REACHED]]]);
    expect(aimedAt('spar_thanks')[0]).toEqual([['author_global_person_id', REACHED]]);
    expect(db.rpc.mock.calls).toEqual([['fightbook_flags_erase', { p_uid: LEA, p_ids: REACHED }]]);
  });

  it('reads the ids alone, and the receipt counts each profile once', async () => {
    const { service, db } = world();
    const counts = await service.redactSubject(LEA);

    // `email` alone: the profiles' and the claimed rows', for the people drafts that hold one. The
    // names and the Event: for the drafts that name them.
    expect(new Set(selectsFor(db.from, 'global_persons'))).toEqual(
      new Set(['id', 'email', 'display_name, given_name, family_name, hema_ratings_id']),
    );
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(
      new Set(['id', 'id, email', 'email', 'event_id, given_name, family_name, hema_ratings_id']),
    );
    expect(counts['global_persons']).toBe(3);
    expect(counts['persons']).toBe(3);
  });

  it('a merge undone afterwards leaves the duplicate hidden, and holds no account', async () => {
    const { service, profileOf } = world();
    await service.redactSubject(LEA);

    // What `revert_fighter_merge` writes on the source.
    const reverted = { ...profileOf('duplicate'), merged_into_id: null, deleted_at: null };
    expect(isReachable(reverted as never)).toBe(false);
    expect(reverted).toMatchObject({ claimed_by_user_id: null });
  });

  // Race: an admin merges a profile into hers while the erasure runs. It reads again; a merge that
  // commits after its last read is one made after the erasure.
  it('a merge into the profile after the first read is reached', async () => {
    const { service, profileOf } = world((call, { global_persons }) => {
      if (call.table === 'workshop_instructors' && call.nth === 1)
        Object.assign(
          global_persons.find((p) => p['id'] === 'stranger')!,
          {
            merged_into_id: GP_LEA,
            deleted_at: '2026-12-01T10:00:00Z',
          },
        );
    });
    await service.redactSubject(LEA);
    expect(profileOf('stranger')).toMatchObject(ERASED);
  });

  // Race: the other way round, her profile is merged into one nobody holds: the claim moves to it
  // (0271), and her own row is the merged-away one.
  it('a merge of the profile into another after the first read erases both', async () => {
    const { service, profileOf } = world((call, { global_persons }) => {
      if (call.table !== 'workshop_instructors' || call.nth !== 1) return;
      const of = (id: string) => global_persons.find((p) => p['id'] === id)!;
      Object.assign(of(GP_LEA), { merged_into_id: 'stranger', claimed_by_user_id: null });
      Object.assign(of('stranger'), { claimed_by_user_id: LEA });
    });
    await service.redactSubject(LEA);

    for (const id of [...REACHED, 'stranger'])
      expect(profileOf(id)).toMatchObject({ ...ERASED, claimed_by_user_id: null });
    expect(profileOf('heldByPaul')).toEqual(profile('heldByPaul', PROFILES['heldByPaul']));
  });

  it('a failed read of the duplicates stops it before the profile forgets the account', async () => {
    quietFailedCalls();
    const { service, db } = world();
    // The first is the profile the account claims.
    const failed = failCall(db.from, { table: 'global_persons', verb: 'select', nth: 2 });

    await expect(service.redactSubject(LEA)).rejects.toThrow();
    expect(failed()).toBe(true);
    expect(db.writes).toEqual([]);
  });
});

describe('the merged-away profiles an anonymisation reaches (ruling 1262)', () => {
  it.each(REACHED)('%s takes the pseudonym and a slug of its own', async (id) => {
    const { service, profileOf, rowOf } = world();
    await service.anonymiseGlobalPerson(GP_LEA);

    const pseudonym = pseudonymFor(GP_LEA);
    expect(profileOf(id)).toEqual({
      ...profile(id, PROFILES[id]),
      ...ERASED,
      display_name: pseudonym,
      given_name: pseudonym,
      family_name: '',
      slug: slugFor(id),
      updated_at: expect.any(String),
    });
    expect(rowOf(id)).toEqual({
      ...onRoster(`row of ${id}`, id),
      ...nulls(PERSON_NULLED),
      given_name: pseudonym,
      family_name: '',
    });
  });

  it.each(LEFT)('leaves %s alone', async (id) => {
    const { service, profileOf, rowOf } = world();
    await service.anonymiseGlobalPerson(GP_LEA);

    expect(profileOf(id)).toEqual(profile(id, PROFILES[id]));
    expect(rowOf(id)).toEqual(onRoster(`row of ${id}`, id));
  });

  it('counts every profile and row, and aims at the duplicates too', async () => {
    const { service, db } = world();
    const { counts } = await service.anonymiseGlobalPerson(GP_LEA);

    expect(counts).toMatchObject({ global_persons: 3, persons: 3 });
    expect(
      db.writes.filter((w) => w.table === 'directory_follows').map((w) => w.filters[0]!.args),
    ).toEqual([['followed_global_person_id', REACHED]]);
  });

  it('a merge into the profile while it runs is reached', async () => {
    const { service, profileOf } = world((call, { global_persons }) => {
      if (call.table === 'persons' && call.op === 'update' && call.nth === 1)
        Object.assign(
          global_persons.find((p) => p['id'] === 'stranger')!,
          {
            merged_into_id: GP_LEA,
          },
        );
    });
    await service.anonymiseGlobalPerson(GP_LEA);
    expect(profileOf('stranger')).toMatchObject({ ...ERASED, slug: slugFor('stranger') });
  });

  it('merges that never stop landing fail it', async () => {
    let landed = 0;
    const { service } = world((call, { global_persons }) => {
      if (call.table === 'persons' && call.op === 'update')
        global_persons.push(profile(`late ${++landed}`, { merged_into_id: GP_LEA }));
    });
    await expect(service.anonymiseGlobalPerson(GP_LEA)).rejects.toThrow(
      'the erasure kept finding new rows',
    );
  });
});
