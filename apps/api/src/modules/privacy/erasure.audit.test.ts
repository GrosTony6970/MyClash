/**
 * An erasure scrubs the audit payloads about the person, whichever erasure it is: an account
 * deletion and a super admin's anonymisation go through one owner (`erasure-audit.ts`). A deletion
 * takes the rows the account wrote too; an anonymised person's account stays in use, so what it wrote
 * keeps what it says of other people (ruling 1268). A fighter
 * merge copies both whole profiles into its audit row, so what an erasure nulls on the profile
 * would stay readable there.
 */
import { Logger } from '@nestjs/common';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { VISIBILITY_FIELDS } from '../fighters/public-visibility';
import { redactAuditPayloads } from './erasure-audit';
import { ErasureService } from './erasure.service';
import {
  AUDIT_PII_KEYS,
  GLOBAL_PERSON_NULLED,
  PERSON_NULLED,
  REDACTED,
  WORKSHOP_INSTRUCTOR_NULLED,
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
  'team_member_ratings',
  'global_person_claim_tokens',
  'global_person_claim_requests',
  'person_email_change_requests',
  'follows',
  'directory_follows',
  'organization_follows',
  'notification_preferences',
  'push_subscriptions',
  'schedule_changes',
  'event_photos',
  'workshop_instructors',
  'registrations',
  'event_referees',
  'referee_qualifications',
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
function world(account: string | null = LEA, seeded: Array<Record<string, unknown>> = [MERGE]) {
  // Kept as written: a second scrub of a row finds it scrubbed.
  const audit = seeded.map((row) => ({ ...row }));
  const db = mockSupabase(
    {
      global_persons: { rows: [{ id: PROFILE, slug: 'lea', claimed_by_user_id: account }] },
      persons: { rows: [{ id: ROW, global_person_id: PROFILE, claimed_by_user_id: account }] },
      ...Object.fromEntries(EMPTY.map((table) => [table, { rows: [] }])),
      // A queue: the audit read filters with `contains`, which the seeded double does not model. Each
      // read finds the same rows, then an empty page: written once only if they are merged by id.
      audit_log: Array.from({ length: 40 }, (_, i) => ({ data: i % 2 ? [] : audit, error: null })),
    },
    { fightbook_flags_erase: () => ({ data: { deleted: 0, cleared: 0 }, error: null }) },
  );
  const ask = db.from.getMockImplementation()!;
  db.from.mockImplementation((table) => {
    const chain = ask(table);
    if (table !== 'audit_log') return chain;
    const update = chain.update.getMockImplementation()!;
    chain.update.mockImplementation((patch) => {
      const call = update(patch);
      for (const row of audit) Object.assign(row, patch);
      return call;
    });
    return chain;
  });
  const user = { ok: true, status: 200, data: { id: LEA }, detail: null };
  const getAuthAdminUser = async () => user;
  return { db, service: new ErasureService({ ...db, getAuthAdminUser } as never) };
}

/** The audit trail as a table that filters; it models no `contains`, so the probes find nothing. */
function seededAudit(rows: Record<string, unknown>[]) {
  const db = mockSupabase({ audit_log: { rows, maxRows: 1000 } });
  const ask = db.from.getMockImplementation()!;
  db.from.mockImplementation((table) => {
    const chain = ask(table);
    chain.contains.mockImplementation(() => chain.eq('id', 'none'));
    return chain;
  });
  return { db };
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
    // A read's first page: the next ones ask the same.
    if (chain['select']!.mock.calls.length === 0 || chain['gt']!.mock.calls.length > 0) return [];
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
const OF_PROFILE_ALONE = [['in', 'entity_id', [PROFILE, ROW]], ...OF_PROFILE];
/** The account as the row's subject, beside the profile's. */
const ABOUT_ACCOUNT = [
  ['in', 'entity_id', [LEA, PROFILE, ROW]],
  ['contains', 'payload_json', { claimed_by_user_id: LEA }],
  ['contains', 'payload_json', { user_id: LEA }],
  ...OF_PROFILE,
];
/** A deletion: the Event rows of a pass first, then the account, what it wrote too, and the profiles. */
const OF_DELETION = [
  ['in', 'entity_id', [ROW]],
  ['contains', 'payload_json', { person_id: ROW }],
  ['eq', 'actor_user_id', LEA],
  ...ABOUT_ACCOUNT.slice(0, -1).map(([verb, column, value]) => [
    verb,
    column,
    column === 'entity_id' ? [LEA, PROFILE] : value,
  ]),
];

describe('the audit payloads of an erased person', () => {
  it.each([
    ['an account deletion', async (s: ErasureService) => s.redactSubject(LEA), OF_DELETION],
    [
      'an anonymisation',
      async (s: ErasureService) => (await s.anonymiseGlobalPerson(PROFILE)).counts,
      ABOUT_ACCOUNT,
    ],
  ])(
    '%s scrubs the personal values and keeps the row, its ids and the names',
    async (_, run, asked) => {
      const { db, service } = world();
      const counts = await run(service);

      expect(auditWrites(db)).toEqual([
        { op: 'update', row: { payload_json: SCRUBBED }, where: [['id', 'audit-merge']] },
      ]);
      expect(counts).toMatchObject({ audit_log: 1, 'audit_log.failed': 0 });
      expect(auditReads(db)).toEqual(asked);
      expect(new Set(selectsFor(db.from, 'audit_log'))).toEqual(
        new Set(['id, action, payload_json']),
      );
    },
  );

  it('an anonymisation of a profile no account claimed looks for the profile and its rows only', async () => {
    const { db, service } = world(null);
    const { counts } = await service.anonymiseGlobalPerson(PROFILE);

    expect(auditReads(db)).toEqual(OF_PROFILE_ALONE);
    expect(counts['audit_log']).toBe(1);
  });

  it('a payload that holds nothing personal is not written', async () => {
    const { db, service } = world(LEA, [{ ...MERGE, payload_json: { source: { id: PROFILE } } }]);
    const { counts } = await service.anonymiseGlobalPerson(PROFILE);

    expect(auditWrites(db)).toEqual([]);
    expect(counts['audit_log']).toBe(0);
  });

  // Her own rows as an organiser: one about her account, one about Paul that she only wrote.
  it.each([
    ['an anonymisation', false, ['about-her']],
    ['an account deletion', true, ['wrote-it', 'about-her']],
  ])(
    '%s: the rows about her account go, those she only wrote (%s)',
    async (_, scrubAsActor, ids) => {
      const row = (id: string, over: object) => ({
        id,
        actor_user_id: 'u-other',
        payload_json: { email: 'x@y.z' },
        ...over,
      });
      const { db } = seededAudit([
        row('about-her', { entity_id: LEA }),
        row('wrote-it', { entity_id: 'p-paul', actor_user_id: LEA }),
        row('neither', { entity_id: 'p-paul' }),
      ]);
      const subject = { uid: LEA, scrubAsActor, globalPersonIds: [PROFILE], personIds: [] };

      expect(await redactAuditPayloads(db.service as never, subject)).toEqual({
        audit_log: ids.length,
        'audit_log.failed': 0,
      });
      expect(auditWrites(db).map((w) => w.where[0]![1])).toEqual(ids);
    },
  );

  // PostgREST can cut a read at 1000 rows and says nothing. Only the first and the last row of each run
  // of fifty hold an email, so every page's edges and the short last page are written: a write per
  // row would cost the double a whole chain each, 2300 of them (CI timed it out at 5 s).
  it('reads page after page, by id, and scrubs every row that holds something personal', async () => {
    const id = (i: number) => `audit-${String(i).padStart(5, '0')}`;
    const personal = (i: number) => i % 50 === 0 || i % 50 === 49;
    const rows = Array.from({ length: 2300 }, (_, i) => ({
      id: id(i),
      entity_id: PROFILE,
      payload_json: personal(i) ? { email: `p${i}@example.test` } : { round: i },
    }));
    const scrubbed = rows.flatMap((row, i) => (personal(i) ? [row.id] : []));
    const { db } = seededAudit(rows);
    const subject = { uid: null, scrubAsActor: false, globalPersonIds: [PROFILE], personIds: [] };

    expect(await redactAuditPayloads(db.service as never, subject)).toEqual({
      audit_log: scrubbed.length,
      'audit_log.failed': 0,
    });
    expect(scrubbed).toEqual(
      expect.arrayContaining([id(999), id(1000), id(1999), id(2000), id(2299)]),
    );
    expect(auditWrites(db).map((w) => w.where[0]![1])).toEqual(scrubbed);
    expect(filtersFor(db.from, 'audit_log', 'order').every(([by]) => by === 'id')).toBe(true);
    expect(filtersFor(db.from, 'audit_log', 'gt')).toEqual([
      ['id', 'audit-00999'],
      ['id', 'audit-01999'],
      ['id', 'audit-02299'],
    ]);
  });

  // Best effort, and never claimed: the receipt counts the calls that failed beside the rows scrubbed.
  describe.each([
    // The double answers every read with the row: a deletion's second scrub meets it again.
    ['an account deletion', async (s: ErasureService) => s.redactSubject(LEA), 1],
    [
      'an anonymisation',
      async (s: ErasureService) => (await s.anonymiseGlobalPerson(PROFILE)).counts,
      0,
    ],
  ])('%s', (_, run, scrubbedAfter) => {
    it('a read that fails is said in the log and in the receipt, and the others still scrub', async () => {
      const { db, service } = world();
      const failed = failCall(db.from, { table: 'audit_log', verb: 'select' });
      const counts = await run(service);

      expect(failed()).toBe(true);
      expect(errorLog.mock.calls).toEqual([
        ['the read of audit_log failed: connection_failure (08006)'],
      ]);
      expect(counts).toMatchObject({ audit_log: 1, 'audit_log.failed': 1 });
    });

    it('a write that fails is said in the log and in the receipt', async () => {
      const { db, service } = world();
      failCall(db.from, { table: 'audit_log', verb: 'update' });
      const counts = await run(service);

      expect(errorLog).toHaveBeenCalledOnce();
      expect(counts).toMatchObject({ audit_log: scrubbedAfter, 'audit_log.failed': 1 });
    });
  });
});

describe('the keys an audit payload loses', () => {
  // Every column an erasure nulls is one a whole-row snapshot carries into the audit.
  it('hold every column a Fighter may hide, and every column an erasure nulls', () => {
    const hideable = Object.values(VISIBILITY_FIELDS).flatMap((field) => [...field.columns]);
    const nulled = [...GLOBAL_PERSON_NULLED, ...PERSON_NULLED, ...WORKSHOP_INSTRUCTOR_NULLED];
    for (const key of [...hideable, ...nulled]) expect(AUDIT_PII_KEYS.has(key), key).toBe(true);
  });

  it('cover a snapshot of a merge, with no name lost', () => {
    expect(scrubPii(MERGE.payload_json, 0)).toEqual(SCRUBBED);
  });

  it('cover the short text of the big screen, which a merge writes with both profiles (0369)', () => {
    const source = { display_name: 'Léa', presentation_text: 'Never late.' };
    expect(scrubPii({ source }, 0)).toEqual({
      source: { display_name: 'Léa', presentation_text: REDACTED },
    });
  });
});
