/**
 * Both erasures close the open people drafts that hold the person's address (slice S6, rulings 1053,
 * 1061.10). The story: Marie gave Claude a list with Léa's address, and has not answered. Léa erases
 * her account. The address goes first; the receipt says how many drafts, and holds no address.
 */
import { describe, expect, it } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { RecordedWrite, SupabaseRow } from '../../common/testing/supabase-chain';
import { PERSONAL, VERIFIED, liveErasure, type AccountAnswer } from './erasure-live.fixtures';

const LEA = 'u-lea';
const GP_LEA = 'gp-lea';
const DRAFTS = 'organizer_ai_assistant_drafts';

const onRoster = (id: string, profile: string, email: string | null): SupabaseRow => ({
  ...PERSONAL,
  id,
  global_person_id: profile,
  claimed_by_user_id: null,
  email,
});

/** Léa's profile, a duplicate merged into it, and a row linked to each. */
const world = (account: AccountAnswer = VERIFIED) =>
  liveErasure(
    {
      global_persons: [
        { id: GP_LEA, claimed_by_user_id: LEA, merged_into_id: null, email: 'lea@example.test' },
        {
          id: 'gp-duplicate',
          claimed_by_user_id: null,
          merged_into_id: GP_LEA,
          email: 'lea.old@example.test',
        },
      ],
      persons: [
        onRoster('p-1', GP_LEA, 'l.roux@example.test'),
        onRoster('p-2', 'gp-duplicate', 'lea@example.test'),
      ],
      draftsClosed: [{ id: 'd-1' }],
    },
    undefined,
    account,
  );

/** The address each closing write is about, in order. */
const closedFor = (writes: RecordedWrite[]) =>
  writes
    .filter((write) => write.table === DRAFTS)
    .map((write) => write.filters.find(({ method }) => method === 'contains')?.args[1]);

describe('an account deletion', () => {
  it('closes the drafts of the proven address before any other write, and counts them', async () => {
    const { service, db } = world();
    const counts = await service.redactSubject(LEA);

    expect(db.writes[0]).toMatchObject({ table: DRAFTS, row: { people_emails: null } });
    expect(closedFor(db.writes)).toEqual(['["lea@example.test"]']);
    expect(counts[DRAFTS]).toBe(1);
    expect(JSON.stringify(counts)).not.toContain('@');
    expect(Object.values(counts).every((count) => typeof count === 'number')).toBe(true);
  });

  it('an address the account never confirmed closes none', async () => {
    const unproven = { email: 'lea@example.test', email_confirmed_at: null };
    const { service, db } = world({ ...VERIFIED, data: unproven });
    const counts = await service.redactSubject(LEA);

    expect(closedFor(db.writes)).toEqual([]);
    expect(counts[DRAFTS]).toBe(0);
  });

  it('a close that fails stops it with nothing written: it can be tried again', async () => {
    quietFailedCalls();
    const { service, db } = world();
    failCall(db.from, { table: DRAFTS, verb: 'update' });
    await expect(service.redactSubject(LEA)).rejects.toThrow(`the write of ${DRAFTS}`);
    expect(db.writes).toEqual([]);
  });
});

describe('an anonymisation', () => {
  it('closes the drafts of every address it clears, a merged profile’s too, before it clears them', async () => {
    const { service, db } = world();
    const { counts } = await service.anonymiseGlobalPerson(GP_LEA);

    expect(closedFor(db.writes)).toEqual([
      '["lea@example.test"]',
      '["l.roux@example.test"]',
      '["lea.old@example.test"]',
      '["lea@example.test"]',
    ]);
    expect(counts).toMatchObject({ [DRAFTS]: 4, global_persons: 2, persons: 2 });
    expect(JSON.stringify(counts)).not.toContain('@');
  });

  it('a close that fails leaves the addresses of the profile, so a retry finds them', async () => {
    quietFailedCalls();
    const { service, db } = world();
    failCall(db.from, { table: DRAFTS, verb: 'update' });
    await expect(service.anonymiseGlobalPerson(GP_LEA)).rejects.toThrow(`the write of ${DRAFTS}`);
    expect(db.writes).toEqual([]);

    await service.anonymiseGlobalPerson(GP_LEA);
    expect(closedFor(db.writes)[0]).toBe('["lea@example.test"]');
  });
});
