/**
 * An erasure scrubs the audit payloads about the person, whichever erasure it is: an account
 * deletion and a super admin's anonymisation go through one owner (`erasure-audit.ts`). A fighter
 * merge copies both whole profiles into its audit row, so what an erasure nulls on the profile
 * would stay readable there.
 */
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { VISIBILITY_FIELDS } from '../fighters/public-visibility';
import { ErasureService } from './erasure.service';
import {
  AUDIT_PII_KEYS,
  GLOBAL_PERSON_NULLED,
  PERSON_NULLED,
  REDACTED,
  scrubPii,
} from './erasure-redaction';

const LEA = 'u-lea';
const PROFILE = 'gp-lea';
const ROW = 'p-lea';

const errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
afterEach(() => errorLog.mockClear());
afterAll(() => errorLog.mockRestore());

const MERGE = {
  id: 'audit-merge',
  action: 'fighter.merge',
  payload_json: {
    source: { id: PROFILE, display_name: 'Léa', alias: 'Lame', country_code: 'FR' },
    target: { id: 'gp-other', hema_ratings_id: '1234', gender_category: 'F' },
    moved: { personIds: [ROW] },
  },
};
const SCRUBBED = {
  source: { id: PROFILE, display_name: 'Léa', alias: REDACTED, country_code: REDACTED },
  target: { id: 'gp-other', hema_ratings_id: REDACTED, gender_category: REDACTED },
  moved: { personIds: [ROW] },
};

const EMPTY = [
  'guest_sessions',
  'global_person_claim_tokens',
  'global_person_claim_requests',
  'person_email_change_requests',
  'follows',
  'directory_follows',
  'organization_follows',
  'notification_preferences',
  'push_subscriptions',
  'event_photos',
  'workshop_instructors',
  'spar_requests',
  'spar_private_notes',
  'fightbook_blocks',
  'spar_thanks',
  'spar_anonymous_reviews',
  'fightbook_favourites',
  'fightbook_qr_codes',
  'spar_open_call_answers',
  'spar_open_calls',
  'fightbook_free_now',
  'fightbook_daily_limits',
];

/** Léa's profile, claimed by `account`, her roster row, and the audit rows a read answers. */
function world(account: string | null = LEA, audit: unknown[] = [MERGE]) {
  const db = mockSupabase(
    {
      global_persons: { rows: [{ id: PROFILE, slug: 'lea', claimed_by_user_id: account }] },
      persons: { rows: [{ id: ROW, global_person_id: PROFILE, claimed_by_user_id: account }] },
      ...Object.fromEntries(EMPTY.map((table) => [table, { rows: [] }])),
      // Canned: the reads filter with `contains`, which the seeded double does not model. Every
      // read finds the same rows, so a row is written once only if they are merged by id.
      audit_log: { data: audit, error: null },
    },
    { fightbook_flags_erase: () => ({ data: { deleted: 0, cleared: 0 }, error: null }) },
  );
  const user = { ok: true, status: 200, data: { id: LEA }, detail: null };
  const getAuthAdminUser = async () => user;
  return { db, service: new ErasureService({ ...db, getAuthAdminUser } as never) };
}

const auditWrites = (db: ReturnType<typeof mockSupabase>) =>
  db.writes
    .filter((w) => w.table === 'audit_log')
    .map((w) => ({ op: w.op, row: w.row, where: w.filters.map((f) => f.args) }));

/** Each audit read: the filters that aimed it. */
function auditReads(db: ReturnType<typeof mockSupabase>) {
  return db.from.mock.calls.flatMap(([table], i) => {
    if (table !== 'audit_log') return [];
    const chain = db.from.mock.results[i]!.value as Record<
      string,
      { mock: { calls: unknown[][] } }
    >;
    if (chain['select']!.mock.calls.length === 0) return [];
    return ['eq', 'in', 'contains'].flatMap((verb) =>
      chain[verb]!.mock.calls.map((args) => [verb, ...args]),
    );
  });
}

const OF_PROFILE = [
  ['contains', 'payload_json', { global_person_id: PROFILE }],
  ['contains', 'payload_json', { fighter_id: PROFILE }],
  ['contains', 'payload_json', { source: { id: PROFILE } }],
  ['contains', 'payload_json', { target: { id: PROFILE } }],
  ['contains', 'payload_json', { person_id: ROW }],
];
const OF_ACCOUNT = [
  ['eq', 'actor_user_id', LEA],
  ['in', 'entity_id', [LEA, PROFILE, ROW]],
  ['contains', 'payload_json', { claimed_by_user_id: LEA }],
  ['contains', 'payload_json', { user_id: LEA }],
  ...OF_PROFILE,
];

describe('the audit payloads of an erased person', () => {
  it.each([
    ['an account deletion', async (s: ErasureService) => s.redactSubject(LEA)],
    [
      'an anonymisation',
      async (s: ErasureService) => (await s.anonymiseGlobalPerson(PROFILE)).counts,
    ],
  ])('%s scrubs the personal values and keeps the row, its ids and the names', async (_, run) => {
    const { db, service } = world();
    const counts = await run(service);

    expect(auditWrites(db)).toEqual([
      { op: 'update', row: { payload_json: SCRUBBED }, where: [['id', 'audit-merge']] },
    ]);
    expect(counts['audit_log']).toBe(1);
    expect(auditReads(db)).toEqual(OF_ACCOUNT);
    expect(new Set(selectsFor(db.from, 'audit_log'))).toEqual(
      new Set(['id, action, payload_json']),
    );
  });

  it('an anonymisation of a profile no account claimed looks for the profile and its rows only', async () => {
    const { db, service } = world(null);
    const { counts } = await service.anonymiseGlobalPerson(PROFILE);

    expect(auditReads(db)).toEqual([['in', 'entity_id', [PROFILE, ROW]], ...OF_PROFILE]);
    expect(counts['audit_log']).toBe(1);
  });

  it('a payload that holds nothing personal is not written', async () => {
    const { db, service } = world(LEA, [{ ...MERGE, payload_json: { source: { id: PROFILE } } }]);
    const { counts } = await service.anonymiseGlobalPerson(PROFILE);

    expect(auditWrites(db)).toEqual([]);
    expect(counts['audit_log']).toBe(0);
  });

  it('a read that fails is said in the log, and the others still scrub', async () => {
    const { db, service } = world();
    const failed = failCall(db.from, { table: 'audit_log', verb: 'select' });
    const { counts } = await service.anonymiseGlobalPerson(PROFILE);

    expect(failed()).toBe(true);
    expect(errorLog.mock.calls).toEqual([
      ['the read of audit_log failed: connection_failure (08006)'],
    ]);
    expect(counts['audit_log']).toBe(1);
  });
});

describe('the keys an audit payload loses', () => {
  // Every column an erasure nulls is one a whole-row snapshot carries into the audit.
  it('hold every column a Fighter may hide, and every column an erasure nulls', () => {
    const hideable = Object.values(VISIBILITY_FIELDS).flatMap((field) => [...field.columns]);
    for (const key of [...hideable, ...GLOBAL_PERSON_NULLED, ...PERSON_NULLED])
      expect(AUDIT_PII_KEYS.has(key), key).toBe(true);
  });

  it('cover a snapshot of a merge, with no name lost', () => {
    expect(scrubPii(MERGE.payload_json, 0)).toEqual(SCRUBBED);
  });
});
