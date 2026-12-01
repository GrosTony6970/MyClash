/**
 * An account deletion clears the Event rows that point to the erased profile, linked to the account
 * or not (operator ruling 1261).
 *
 * A row is the account's only when it carries the account's address (ruling 49(b)), so a row an
 * organiser typed with another address, or none, kept the erased person's data for good.
 */
import { describe, expect, it } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { PERSON_NULLED, nulls } from './erasure-redaction';
import { PERSONAL, liveErasure, type Call } from './erasure-live.fixtures';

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
  linked: { global_person_id: GP_LEA, email: 'lea.old@example.test' },
  linkedByPaul: { global_person_id: GP_LEA, claimed_by_user_id: PAUL },
  namesake: {},
  namesakeOfOther: { global_person_id: 'gp-other' },
};

function world(after?: (call: Call, persons: SupabaseRow[]) => void) {
  const persons = Object.entries(ROWS).map(([id, over]) => row(id, over));
  const global_persons = [
    { id: GP_LEA, claimed_by_user_id: LEA, merged_into_id: null },
    { id: 'gp-other', claimed_by_user_id: null, merged_into_id: null },
  ];
  const erasure = liveErasure({ global_persons, persons }, (call) => after?.(call, persons));
  const find = (id: string) => persons.find((person) => person['id'] === id)!;
  return { ...erasure, persons, find };
}

const ERASED = nulls(PERSON_NULLED);
const kept = (id: string) => row(id, ROWS[id]!);

describe('the Event rows an account deletion clears (ruling 1261)', () => {
  it.each(['claimed', 'claimedUnlinked', 'linked'])(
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

  it.each(['linkedByPaul', 'namesake', 'namesakeOfOther'])(
    'the %s row is left alone',
    async (id) => {
      const { service, find } = world();
      await service.redactSubject(LEA);
      expect(find(id)).toEqual(kept(id));
    },
  );

  it('the reads name their rows, and the receipt counts each row once', async () => {
    const { service, db } = world();
    const counts = await service.redactSubject(LEA);

    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(new Set(['id']));
    expect(counts['persons']).toBe(3);
    expect(counts['global_persons']).toBe(1);
  });

  it('device sessions and audit payloads of a linked row go too', async () => {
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
      if (call.table === 'guest_sessions' && call.nth === 1)
        persons.push(row('late', { global_person_id: GP_LEA }));
    });
    const counts = await service.redactSubject(LEA);

    expect(find('late')).toMatchObject(ERASED);
    expect(counts['persons']).toBe(4);
  });

  // Race: another account claims the row (its own address) between the read and the write.
  it('a row another account claims after the read is left alone', async () => {
    const { service, find } = world((call, persons) => {
      if (call.table === 'guest_sessions' && call.nth === 1)
        Object.assign(
          persons.find((p) => p['id'] === 'linked')!,
          {
            claimed_by_user_id: PAUL,
            claim_status: 'claimed',
          },
        );
    });
    await service.redactSubject(LEA);

    expect(find('linked')).toEqual({
      ...kept('linked'),
      claimed_by_user_id: PAUL,
      claim_status: 'claimed',
    });
  });

  // Race: an organiser's save frees her row from the account (203a) between the read and the write.
  it('a row freed from the account after the read is cleared', async () => {
    const { service, find } = world((call, persons) => {
      if (call.table === 'guest_sessions' && call.nth === 1)
        Object.assign(
          persons.find((p) => p['id'] === 'claimedUnlinked')!,
          {
            claimed_by_user_id: null,
            claim_status: 'unclaimed',
          },
        );
    });
    await service.redactSubject(LEA);

    expect(find('claimedUnlinked')).toMatchObject(ERASED);
  });

  it('a failed read of the rows stops it before the profile forgets the account', async () => {
    quietFailedCalls();
    const { service, db } = world();
    const failed = failCall(db.from, { table: 'persons', verb: 'select', columns: 'id', nth: 2 });

    await expect(service.redactSubject(LEA)).rejects.toThrow();
    expect(failed()).toBe(true);
    expect(db.writes.filter((w) => w.table === 'global_persons')).toEqual([]);
  });
});
