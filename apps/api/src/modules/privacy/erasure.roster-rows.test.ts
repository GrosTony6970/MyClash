/**
 * Which Event rows an account deletion clears (operator rulings 1261 and 1269): those the account
 * claims, and an unclaimed one linked to the erased profile that carries the account's own verified
 * address.
 *
 * The link alone proves nothing. A Fighter types the HEMA Ratings id, the name and the Club of her own
 * profile, and an import links a row by them: Eve types Léa's id, an organiser imports Léa, and Léa's
 * row sits on Eve's profile. Eve's account deletion must not touch it.
 */
import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { PERSON_NULLED, nulls } from './erasure-redaction';
import {
  PERSONAL,
  VERIFIED,
  liveErasure,
  type AccountAnswer,
  type Call,
} from './erasure-live.fixtures';

const LEA = 'u-lea';
const PAUL = 'u-paul';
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

const ROWS: Record<string, SupabaseRow> = {
  claimed: { global_person_id: GP_LEA, claimed_by_user_id: LEA },
  claimedUnlinked: { claimed_by_user_id: LEA },
  linked: { global_person_id: GP_LEA, email: 'LEA@Example.test' },
  linkedNoAddress: { global_person_id: GP_LEA, email: null },
  linkedOtherAddress: { global_person_id: GP_LEA, email: 'lea.old@example.test' },
  linkedByPaul: { global_person_id: GP_LEA, claimed_by_user_id: PAUL },
  namesake: {},
  namesakeOfOther: { global_person_id: 'gp-other' },
};

function world(
  after?: (call: Call, persons: SupabaseRow[]) => void,
  account: AccountAnswer = VERIFIED,
) {
  const persons = Object.entries(ROWS).map(([id, over]) => row(id, over));
  const global_persons = [
    // The address a profile carries proves nothing: an organiser's row mints it.
    {
      id: GP_LEA,
      claimed_by_user_id: LEA,
      merged_into_id: null,
      email: 'lea.old@example.test',
    },
    { id: 'gp-other', claimed_by_user_id: null, merged_into_id: null },
  ];
  const seed = { global_persons, persons };
  const erasure = liveErasure(seed, (call) => after?.(call, persons), account);
  const find = (id: string) => persons.find((person) => person['id'] === id)!;
  return { ...erasure, persons, find };
}

/** Lands `change` on the row between the erasure's read and its write. */
const between = (id: string, change: SupabaseRow) => (call: Call, persons: SupabaseRow[]) => {
  if (call.table === 'workshop_instructors' && call.nth === 1)
    Object.assign(
      persons.find((person) => person['id'] === id)!,
      change,
    );
};

/** What the audit scrub asked for. */
const auditFilters = (db: ReturnType<typeof world>['db']) =>
  db.from.mock.calls.flatMap(([table], i) => {
    if (table !== 'audit_log') return [];
    const chain = db.from.mock.results[i]!.value as Record<
      string,
      { mock: { calls: unknown[][] } }
    >;
    return [...chain['in']!.mock.calls, ...chain['contains']!.mock.calls];
  });

const ERASED = nulls(PERSON_NULLED);
const kept = (id: string) => row(id, ROWS[id]!);
const CLEARED = ['claimed', 'claimedUnlinked', 'linked'];
const LEFT = Object.keys(ROWS).filter((id) => !CLEARED.includes(id));

describe('the Event rows an account deletion clears (rulings 1261, 1269)', () => {
  it.each(CLEARED)(
    'the %s row loses its personal data and its account, and keeps the name and the Club',
    async (id) => {
      const { service, find } = world();
      await service.redactSubject(LEA);

      expect(find(id)).toEqual({
        ...kept(id),
        ...ERASED,
        claimed_by_user_id: null,
        claim_status: 'unclaimed',
      });
    },
  );

  it.each(LEFT)('the %s row is left alone', async (id) => {
    const { service, find } = world();
    await service.redactSubject(LEA);
    expect(find(id)).toEqual(kept(id));
  });

  it("Eve types Léa's HEMA Ratings id, an import puts Léa's row on Eve's profile: Eve's deletion leaves it alone", async () => {
    const leasRow = row('lea', { global_person_id: 'gp-eve' });
    const eves = { email: 'eve@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' };
    const { service, db } = liveErasure(
      {
        global_persons: [
          {
            id: 'gp-eve',
            claimed_by_user_id: 'u-eve',
            merged_into_id: null,
            hema_ratings_id: PERSONAL.hema_ratings_id,
          },
        ],
        persons: [leasRow],
      },
      undefined,
      { ...VERIFIED, data: eves },
    );
    const counts = await service.redactSubject('u-eve');

    expect(leasRow).toEqual(row('lea', { global_person_id: 'gp-eve' }));
    expect(counts['persons']).toBe(0);
    // Nor her device's session.
    expect(db.writes.filter((w) => w.table === 'guest_sessions')).toEqual([]);
  });

  it.each<[string, AccountAnswer]>([
    ['not confirmed', { ...VERIFIED, data: { ...VERIFIED.data, email_confirmed_at: null } }],
    ['absent', { ...VERIFIED, data: {} }],
    ['gone with its account', { ok: false, status: 404, data: null, detail: null }],
  ])('an address %s proves nothing', async (_, account) => {
    const { service, find } = world(undefined, account);
    await service.redactSubject(LEA);

    expect(find('linked')).toEqual(kept('linked'));
    expect(find('claimed')).toMatchObject(ERASED);
  });

  it.each([429, 500, 0, 403])(
    'an auth server that answers %s stops it, with nothing written',
    async (status) => {
      const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { service, db } = world(undefined, { ok: false, status, data: null, detail: null });

      await expect(service.redactSubject(LEA)).rejects.toThrow('the read of the account failed');
      expect(db.writes).toEqual([]);
      expect(error).toHaveBeenCalledOnce();
      error.mockRestore();
    },
  );

  it('the reads name their rows, and the receipt counts each row once', async () => {
    const { service, db, getAuthAdminUser } = world();
    const counts = await service.redactSubject(LEA);

    expect(getAuthAdminUser.mock.calls).toEqual([[LEA]]);
    // `email` alone: the claimed rows', for the people drafts that hold one. The names and the Event:
    // for the drafts that name them.
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(
      new Set(['id', 'id, email', 'email', 'event_id, given_name, family_name, hema_ratings_id']),
    );
    expect(filtersFor(db.from, 'persons', 'in')[0]).toEqual(['global_person_id', [GP_LEA]]);
    expect(counts['persons']).toBe(3);
    expect(counts['global_persons']).toBe(1);
  });

  it('the device sessions of the rows it clears go too', async () => {
    const { service, db } = world();
    await service.redactSubject(LEA);

    const sessions = db.writes.filter((w) => w.table === 'guest_sessions');
    expect(sessions.map((w) => w.filters.map((f) => f.args))).toEqual([
      [['person_id', ['claimed', 'claimedUnlinked', 'linked']]],
    ]);
  });

  // Race: an import links a new row to the profile while the erasure runs. It reads again before
  // the profile forgets the account; a row that lands after that is one typed after the erasure.
  it('a row an import lands after the first read is cleared', async () => {
    const { service, find } = world((call, persons) => {
      if (call.table === 'workshop_instructors' && call.nth === 1)
        persons.push(row('late', { global_person_id: GP_LEA }));
    });
    const counts = await service.redactSubject(LEA);

    expect(find('late')).toMatchObject(ERASED);
    expect(counts['persons']).toBe(4);
  });

  // Race: another account claims the row between the read and the write.
  it('a row another account claims after the read is left alone', async () => {
    const claim = { claimed_by_user_id: PAUL, claim_status: 'claimed' };
    const { service, find, db } = world(between('linked', claim));
    const counts = await service.redactSubject(LEA);

    expect(find('linked')).toEqual({ ...kept('linked'), ...claim });
    // Nor its device session, nor what the audit says of it.
    const sessions = db.writes.filter((w) => w.table === 'guest_sessions');
    expect(sessions.map((w) => w.filters[0]!.args)).toEqual([
      ['person_id', ['claimed', 'claimedUnlinked']],
    ]);
    expect(JSON.stringify(auditFilters(db))).not.toContain('"linked"');
    expect(counts['persons']).toBe(2);
  });

  // Race: an organiser gives the row another address (203a frees a claimed one): not hers any more.
  it.each([
    ['linked', { email: 'tom@example.test' }],
    [
      'claimedUnlinked',
      { email: 'tom@example.test', claimed_by_user_id: null, claim_status: 'unclaimed' },
    ],
  ])('the %s row given another address after the read is left alone', async (id, change) => {
    const { service, find } = world(between(id, change));
    await service.redactSubject(LEA);

    expect(find(id)).toEqual({ ...kept(id), ...change });
  });

  // A linked row is found by its address, so the address goes last: after its sessions. A draft may know
  // the person by the HEMA Ratings id, so that goes with it.
  it('a failed delete of the sessions leaves the linked row to be found again', async () => {
    const { service, db, find } = world();
    failCall(db.from, { table: 'guest_sessions', verb: 'delete' });
    await expect(service.redactSubject(LEA)).rejects.toThrow('guest_sessions');
    const { email, hema_ratings_id } = kept('linked');
    expect(find('linked')).toMatchObject({ ...ERASED, email, hema_ratings_id });

    await service.redactSubject(LEA);
    expect(find('linked')).toMatchObject(ERASED);
    const sessions = db.writes.filter((w) => w.table === 'guest_sessions').at(-1)!;
    expect(sessions.filters[0]!.args).toEqual([
      'person_id',
      ['claimed', 'claimedUnlinked', 'linked'],
    ]);
  });

  // A cleared address is how a linked row is found no more: what the audit says of it went before.
  it('a failure after the address is cleared finds the audit payloads of the row scrubbed', async () => {
    let addressAtScrub: unknown = 'not asked';
    const { service, db, find } = world((call) => {
      if (call.table === 'audit_log' && call.nth === 1) addressAtScrub = find('linked')['email'];
    });
    failCall(db.from, { table: 'push_subscriptions', verb: 'delete' });
    await expect(service.redactSubject(LEA)).rejects.toThrow('push_subscriptions');

    expect(addressAtScrub).toBe(kept('linked')['email']);
    expect(auditFilters(db)).toContainEqual(['payload_json', { person_id: 'linked' }]);
    // The account's own payloads wait: a retry finds the account by its claims.
    expect(filtersFor(db.from, 'audit_log', 'eq')).toEqual([]);
  });

  it('a failure of the writes that clear the claims finds the payloads of the account scrubbed', async () => {
    quietFailedCalls();
    const { service, db, find } = world();
    // Four writes of the rows before it: the columns, then the address, held then free.
    failCall(db.from, { table: 'persons', verb: 'update', nth: 5 });
    await expect(service.redactSubject(LEA)).rejects.toThrow('redact persons');

    expect(find('claimed')['claimed_by_user_id']).toBe(LEA);
    expect(filtersFor(db.from, 'audit_log', 'eq')).toEqual([['actor_user_id', LEA]]);
    expect(auditFilters(db)).toContainEqual(['payload_json', { source: { id: GP_LEA } }]);
  });

  it('a row only the last write reaches has its payloads scrubbed too', async () => {
    const { service, db, find } = world((call, persons) => {
      if (call.table === 'push_subscriptions')
        persons.push(row('last', { claimed_by_user_id: LEA, claim_status: 'claimed' }));
    });
    const counts = await service.redactSubject(LEA);

    expect(counts['persons']).toBe(4);
    expect(find('last')).toMatchObject({ ...ERASED, claimed_by_user_id: null });
    expect(auditFilters(db).at(-1)).toEqual(['payload_json', { person_id: 'last' }]);
  });

  it('rows that never stop landing fail it, with the account and its claims as they were', async () => {
    let landed = 0;
    const { service, db, find } = world((call, persons) => {
      if (call.table === 'persons' && call.op === 'update')
        persons.push(row(`late ${++landed}`, { global_person_id: GP_LEA }));
    });
    await expect(service.redactSubject(LEA)).rejects.toThrow('the erasure kept finding new rows');

    expect(find('claimed')).toMatchObject({ claimed_by_user_id: LEA, claim_status: 'claimed' });
    expect(db.writes.filter((w) => w.table === 'push_subscriptions')).toEqual([]);
    expect(db.rpc).toHaveBeenCalledTimes(5);
  });

  it('a failed read of the rows stops it before the profile forgets the account', async () => {
    quietFailedCalls();
    const { service, db } = world();
    const failed = failCall(db.from, { table: 'persons', verb: 'select', columns: 'id, email' });

    await expect(service.redactSubject(LEA)).rejects.toThrow();
    expect(failed()).toBe(true);
    expect(db.writes.filter((w) => w.table === 'global_persons')).toEqual([]);
  });
});
