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

const onRoster = (
  id: string,
  profile: string,
  email: string | null,
  claimedBy: string | null = null,
): SupabaseRow => ({
  ...PERSONAL,
  id,
  global_person_id: profile,
  claimed_by_user_id: claimedBy,
  email,
});

/** Léa's profile, a duplicate merged into it, and a row linked to each; `claimed`: more rows. */
const world = (account: AccountAnswer = VERIFIED, claimed: SupabaseRow[] = []) =>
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
        ...claimed,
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
  it('closes the drafts of the proven address first, and again after its passes, and counts them', async () => {
    const { service, db } = world();
    const counts = await service.redactSubject(LEA);

    expect(db.writes[0]).toMatchObject({ table: DRAFTS, row: { people_emails: null } });
    // Her address, and the one of the profile merged into hers: both read before they are cleared.
    const hers = ['["lea@example.test"]', '["lea.old@example.test"]'];
    expect(closedFor(db.writes)).toEqual([...hers, ...hers]);
    expect(counts[DRAFTS]).toBe(4);
    expect(JSON.stringify(counts)).not.toContain('@');
    expect(Object.values(counts).every((count) => typeof count === 'number')).toBe(true);
  });

  it('closes those of the rows it claims too, read before they are cleared', async () => {
    const claimed = [onRoster('p-3', 'gp-else', 'l.roux@example.test', LEA)];
    const { service, db } = world(VERIFIED, claimed);
    await service.redactSubject(LEA);

    const hers = ['["lea@example.test"]', '["l.roux@example.test"]', '["lea.old@example.test"]'];
    expect(closedFor(db.writes)).toEqual([...hers, ...hers]);
  });

  // Marie's list lands while the erasure runs: the second close finds it. A failure there leaves the
  // claims, so the account can be erased again.
  it('closes the second time once the rows are cleared, before the claims go', async () => {
    const { service, db } = world();
    await service.redactSubject(LEA);

    const at = (is: (write: RecordedWrite) => boolean) => db.writes.map(is).lastIndexOf(true);
    const clears = (column: string) => (write: RecordedWrite) =>
      write.table === 'persons' && (write.row as SupabaseRow)[column] === null;
    const again = at((write) => write.table === DRAFTS);
    const cleared = db.writes.findIndex(clears('email'));
    expect(cleared).toBeGreaterThan(0);
    expect(again).toBeGreaterThan(cleared);
    expect(at(clears('claimed_by_user_id'))).toBeGreaterThan(again);
  });

  it('an address the account never confirmed closes none: only those its deletion clears do', async () => {
    const unproven = { email: 'typed@example.test', email_confirmed_at: null };
    const { service, db } = world({ ...VERIFIED, data: unproven });
    await service.redactSubject(LEA);

    const cleared = ['["lea@example.test"]', '["lea.old@example.test"]'];
    expect(closedFor(db.writes)).toEqual([...cleared, ...cleared]);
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
      // Once more when both profiles are done, each address once.
      '["lea@example.test"]',
      '["l.roux@example.test"]',
      '["lea.old@example.test"]',
    ]);
    expect(counts).toMatchObject({ [DRAFTS]: 7, global_persons: 2, persons: 2 });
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
