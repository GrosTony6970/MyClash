import { vi } from 'vitest';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { FIGHTBOOK_ROWS } from './erasure-fightbook';
import { ERASED_PERSON_ROWS } from './erasure-person-rows';
import { ErasureService } from './erasure.service';

/** The tables an erasure deletes from or updates beside the two these tests seed. */
const OTHERS = [
  ...ERASED_PERSON_ROWS.map(([table]) => table),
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
  // Read for what a draft may name the person by (`draft-names.ts`).
  'registrations',
  'event_referees',
  'referee_qualifications',
  ...FIGHTBOOK_ROWS.map(([table]) => table),
];

/** What a person's row holds before an erasure: every column of it that an erasure may null. */
export const PERSONAL = {
  email: 'lea@example.test',
  notes: 'left knee',
  date_of_birth: '1990-01-01',
  gender_category: 'woman',
  hema_ratings_id: '1234',
};

/** What the auth server says of the account that is erased. */
export interface AccountAnswer {
  ok: boolean;
  status: number;
  data: { email?: string; email_confirmed_at?: string | null } | null;
  detail: unknown;
}
export const VERIFIED: AccountAnswer = {
  ok: true,
  status: 200,
  data: { email: 'Lea@example.test', email_confirmed_at: '2026-01-01T00:00:00Z' },
  detail: null,
};

/** One call the erasure made, once it has answered. */
export interface Call {
  table: string;
  op: 'read' | 'update' | 'delete';
  /** How many calls of this kind on this table, this one included. */
  nth: number;
}

/** The two tables these tests seed, and any other table's rows (empty when not given). */
type Seed = {
  global_persons: SupabaseRow[];
  persons: SupabaseRow[];
  others?: Record<string, SupabaseRow[]>;
  drafts?: SupabaseRow[];
};

const tablesOf = (seed: Seed) =>
  mockSupabase(
    {
      ...Object.fromEntries(OTHERS.map((table) => [table, { rows: seed.others?.[table] ?? [] }])),
      global_persons: { rows: seed.global_persons },
      persons: { rows: seed.persons },
      // Canned: it filters with `contains` on an object, which the seeded double does not model.
      audit_log: { data: [], error: null },
      organizer_ai_assistant_drafts: { rows: seed.drafts ?? [] },
    },
    { fightbook_flags_erase: () => ({ data: { deleted: 0, cleared: 0 }, error: null }) },
  );

/**
 * An erasure over tables that KEEP what it writes, so a later read of it sees an earlier write, and
 * `after` can land another writer's row between two of its calls (a named race).
 */
export function liveErasure(
  seed: Seed,
  after: (call: Call) => void = () => undefined,
  account: AccountAnswer = VERIFIED,
) {
  const db = tablesOf(seed);
  const calls = new Map<string, number>();
  const ask = db.from.getMockImplementation()!;
  db.from.mockImplementation((table) => {
    const chain = ask(table);
    let op: Call['op'] = 'read';
    let patch: SupabaseRow | null = null;
    for (const verb of ['update', 'delete'] as const) {
      const call = chain[verb].getMockImplementation() as (row?: unknown) => typeof chain;
      chain[verb].mockImplementation((row?: SupabaseRow) => {
        op = verb;
        patch = row ?? null;
        return call(row);
      });
    }
    const answer = chain.then.bind(chain);
    chain.then = ((ok: (value: never) => unknown, ko?: never) =>
      answer((result) => {
        if (patch)
          for (const row of (result.data ?? []) as SupabaseRow[]) Object.assign(row, patch);
        // A read answers a copy: what is written after it does not change what was read.
        const answered = op === 'read' ? { ...result, data: structuredClone(result.data) } : result;
        const key = `${table}.${op}`;
        calls.set(key, (calls.get(key) ?? 0) + 1);
        after({ table, op, nth: calls.get(key)! });
        return ok(answered as never);
      }, ko)) as typeof chain.then;
    return chain;
  });
  const getAuthAdminUser = vi.fn(async (id: string) => ({
    ...account,
    data: account.data && { id, ...account.data },
  }));
  return {
    db,
    getAuthAdminUser,
    service: new ErasureService({ ...db, getAuthAdminUser } as never),
  };
}
