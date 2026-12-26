import { describe, expect, it } from 'vitest';
import { removedProfileCode } from '@myclash/types/removed-profile';
import { ErasureService } from './erasure.service';
import { AUDIT_PII_KEYS, REDACTED, pseudonymFor, scrubPii, slugFor } from './erasure-redaction';

/**
 * Supabase mock keyed BY TABLE NAME, never by call order.
 *
 * redactSubject issues a dozen queries whose order is an implementation detail;
 * an ordered mockReturnValueOnce chain silently desyncs the moment a step is
 * added or moved, and the resulting failure points at the wrong line.
 */
interface TableLog {
  updates: Record<string, unknown>[];
  deletes: number;
  rows: Record<string, unknown>[];
  /** Each `.in(column, values)` asked of the table: which rows a step aims at. */
  ins: [string, unknown][];
}

function makeSupabase(
  seed: Record<string, Record<string, unknown>[]> = {},
  failing: readonly string[] = [],
  storage: unknown = undefined,
) {
  const log: Record<string, TableLog> = {};
  const tableLog = (table: string): TableLog =>
    (log[table] ??= { updates: [], deletes: 0, rows: seed[table] ?? [], ins: [] });

  const service = {
    from(table: string) {
      const entry = tableLog(table);
      const result = {
        data: entry.rows,
        error: failing.includes(table) ? { message: `${table} is down` } : null,
      };
      const chain: Record<string, unknown> = {
        ...Object.fromEntries(
          ['select', 'eq', 'is', 'order', 'limit', 'gt'].map((verb) => [verb, () => chain]),
        ),
        in: (column: string, values: unknown) => {
          entry.ins.push([column, values]);
          return chain;
        },
        contains: () => chain,
        maybeSingle: () => Promise.resolve({ data: entry.rows[0] ?? null, error: null }),
        insert: (row: Record<string, unknown>) => {
          entry.updates.push({ __insert: row });
          return Promise.resolve({ data: null, error: null });
        },
        update: (patch: Record<string, unknown>) => {
          entry.updates.push(patch);
          return chain;
        },
        delete: () => {
          entry.deletes += 1;
          return chain;
        },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
      };
      return chain;
    },
    // The flag erasure; its payload and counts are held in erasure.aimed-rows.test.ts.
    rpc: async () => ({ data: { deleted: 0, cleared: 0 }, error: null }),
    storage,
  };
  const account = { ok: true, status: 200, data: { id: 'u1' }, detail: null };
  return { supabase: { service, getAuthAdminUser: async () => account } as never, log };
}

/** The Workshop photo bucket: each line's folder holds one file; `remove` may fail. */
function photoBucket(removeError: string | null = null) {
  const removed: string[][] = [];
  const bucket = {
    list: async (folder: string) => ({ data: [{ name: 'photo-1.png' }], error: null, folder }),
    remove: async (keys: string[]) => {
      removed.push(keys);
      return { data: [], error: removeError ? { message: removeError } : null };
    },
  };
  return { storage: { from: () => bucket }, removed };
}

describe('scrubPii', () => {
  it('redacts contact details but KEEPS names', () => {
    // The posture: names stay on published results, so stripping them from an
    // internal audit payload would be incoherent.
    const scrubbed = scrubPii(
      { given_name: 'Jean', family_name: 'Dupont', email: 'jean@example.com' },
      0,
    ) as Record<string, unknown>;

    expect(scrubbed['given_name']).toBe('Jean');
    expect(scrubbed['family_name']).toBe('Dupont');
    expect(scrubbed['email']).toBe(REDACTED);
  });

  it('reaches PII nested inside a row snapshot', () => {
    // merge.service and exchange_edit_request.approve embed whole rows.
    const scrubbed = scrubPii(
      { source: { id: 'g1', email: 'a@b.c', notes: 'private' }, count: 2 },
      0,
    ) as Record<string, { email: string; notes: string }>;

    expect(scrubbed['source']!.email).toBe(REDACTED);
    expect(scrubbed['source']!.notes).toBe(REDACTED);
  });

  it('walks arrays and preserves payload shape', () => {
    const scrubbed = scrubPii({ people: [{ email: 'a@b.c' }, { email: 'd@e.f' }] }, 0) as {
      people: { email: string }[];
    };
    expect(scrubbed.people).toHaveLength(2);
    expect(scrubbed.people.every((p) => p.email === REDACTED)).toBe(true);
  });

  it('leaves a payload with no PII byte-identical', () => {
    // redactAuditPayloads skips the UPDATE when nothing changed; this is what
    // makes that comparison meaningful rather than rewriting every row.
    const payload = { action: 'ruleset.publish', version: '1.0.0', count: 3 };
    expect(JSON.stringify(scrubPii(payload, 0))).toBe(JSON.stringify(payload));
  });

  it('does not recurse past the depth bound', () => {
    let deep: Record<string, unknown> = { email: 'leaf@example.com' };
    for (let i = 0; i < 20; i += 1) deep = { nested: deep };
    expect(() => scrubPii(deep, 0)).not.toThrow();
  });

  it('ignores null values so a cleared field is not turned into a string', () => {
    const scrubbed = scrubPii({ email: null }, 0) as Record<string, unknown>;
    expect(scrubbed['email']).toBeNull();
  });
});

describe('pseudonym', () => {
  it('is stable for an id and role-agnostic', () => {
    // global_persons covers referees and instructors, so "Fighter #…" would be
    // wrong for most of the people this can apply to.
    expect(pseudonymFor('abc')).toBe(pseudonymFor('abc'));
    expect(pseudonymFor('abc')).toMatch(/^Anonym\. [0-9a-f]{8}$/);
    expect(pseudonymFor('abc')).not.toBe(pseudonymFor('xyz'));
  });

  it('derives the slug from the id so rotation cannot collide', () => {
    expect(slugFor('abc')).toBe(`removed-profile-${removedProfileCode(pseudonymFor('abc'))}`);
  });
});

describe('ErasureService.redactSubject', () => {
  it('nulls the profile extras and sets account_deleted_at, but not deleted_at', async () => {
    const { supabase, log } = makeSupabase();
    await new ErasureService(supabase).redactSubject('u1');

    const patch = log['global_persons']!.updates[0] as Record<string, unknown>;
    // Ruling 106: a kept email let a claim mail the erased person.
    expect(patch['email']).toBeNull();
    expect(patch['photo_url']).toBeNull();
    expect(patch['bio']).toBeNull();
    expect(patch['date_of_birth']).toBeNull();
    expect(patch['account_deleted_at']).toEqual(expect.any(String));

    // deleted_at belongs to the merge feature: setting it here would drop the
    // person out of the import dedup pool and spawn a duplicate profile at
    // their next event, and bar them as a merge target.
    expect(patch).not.toHaveProperty('deleted_at');

    // Names stay — the competitor survives the person.
    expect(patch).not.toHaveProperty('display_name');
    expect(patch).not.toHaveProperty('given_name');
    expect(patch).not.toHaveProperty('slug');
  });

  it("deletes the profile's FightBook rows before the profile forgets the account, and switches FightBook off", async () => {
    const { supabase, log } = makeSupabase({ global_persons: [{ id: 'g1' }] });
    await new ErasureService(supabase).redactSubject('u1');

    for (const table of [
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
    ]) {
      expect(log[table]?.deletes, table).toBeGreaterThan(0);
      expect(log[table]!.ins.every(([, ids]) => JSON.stringify(ids) === '["g1"]')).toBe(true);
    }
    const patch = log['global_persons']!.updates[0] as Record<string, unknown>;
    expect(patch['fightbook_enabled']).toBe(false);
  });

  it('nulls the email on the event roster rows of the account while keeping names', async () => {
    const { supabase, log } = makeSupabase();
    await new ErasureService(supabase).redactSubject('u1');

    const patch = log['persons']!.updates[0] as Record<string, unknown>;
    expect(patch['email']).toBeNull();
    expect(patch['notes']).toBeNull();
    expect(patch['claim_status']).toBe('unclaimed');
    expect(patch).not.toHaveProperty('given_name');
  });

  it('deletes device telemetry and the outbound social graph', async () => {
    const { supabase, log } = makeSupabase({ persons: [{ id: 'p1' }] });
    await new ErasureService(supabase).redactSubject('u1');

    for (const table of [
      'guest_sessions',
      'follows',
      'directory_follows',
      'organization_follows',
      'notification_preferences',
      'push_subscriptions',
      'schedule_changes',
      // The photos the account sent from its personal space (slice 6a).
      'event_photos',
    ]) {
      expect(log[table]?.deletes, `${table} should be deleted`).toBeGreaterThan(0);
    }
  });

  it('deletes ALL claim requests, not just pending ones', async () => {
    const { supabase, log } = makeSupabase();
    await new ErasureService(supabase).redactSubject('u1');
    expect(log['global_person_claim_requests']?.deletes).toBeGreaterThan(0);
    expect(log['global_person_claim_tokens']?.deletes).toBeGreaterThan(0);
  });

  it('wipes what a Workshop says about the person, keeping the name on the line', async () => {
    const { supabase, log } = makeSupabase({ global_persons: [{ id: 'g1' }] });
    const counts = await new ErasureService(supabase).redactSubject('u1');

    expect(log['workshop_instructors']!.updates).toEqual([
      { bio: null, affiliation: null, photo_url: null },
    ]);
    expect(counts).toHaveProperty('workshop_instructors');
  });

  it('wipes the Workshop lines BEFORE the profile forgets the account, so a retry finds them', async () => {
    // The profile ids come from claimed_by_user_id, which the profile update clears.
    const { supabase, log } = makeSupabase({ global_persons: [{ id: 'g1' }] }, [
      'workshop_instructors',
    ]);
    await expect(new ErasureService(supabase).redactSubject('u1')).rejects.toThrow(
      /workshop_instructors/,
    );
    expect(log['global_persons']!.updates).toEqual([]);
  });

  it("wipes the person's own Workshop lines, then deletes each one's photo files", async () => {
    const bucket = photoBucket();
    const { supabase, log } = makeSupabase(
      { global_persons: [{ id: 'g1' }], workshop_instructors: [{ id: 'wi-1' }, { id: 'wi-2' }] },
      [],
      bucket.storage,
    );
    await new ErasureService(supabase).redactSubject('u1');

    // The lines of the erased profile, and no other.
    expect(log['workshop_instructors']!.ins).toEqual([['global_person_id', ['g1']]]);
    expect(log['workshop_instructors']!.updates).toHaveLength(1);
    expect(bucket.removed).toEqual([
      ['workshop_instructors/wi-1/photo-1.png'],
      ['workshop_instructors/wi-2/photo-1.png'],
    ]);
  });

  it('a photo the bucket will not delete stops the erasure before the profile forgets the account', async () => {
    const bucket = photoBucket('timeout');
    const { supabase, log } = makeSupabase(
      { global_persons: [{ id: 'g1' }], workshop_instructors: [{ id: 'wi-1' }] },
      [],
      bucket.storage,
    );
    await expect(new ErasureService(supabase).redactSubject('u1')).rejects.toThrow(
      /could not be deleted/,
    );
    // A retry finds the lines again by the profile, which still names the account.
    expect(log['global_persons']!.updates).toEqual([]);
  });
});

describe('ErasureService.anonymiseGlobalPerson', () => {
  it('replaces the name and rotates the slug, unlike ordinary erasure', async () => {
    const { supabase, log } = makeSupabase();
    await new ErasureService(supabase).anonymiseGlobalPerson('g1');

    const patch = log['global_persons']!.updates[0] as Record<string, unknown>;
    expect(patch['display_name']).toBe(pseudonymFor('g1'));
    expect(patch['slug']).toBe(slugFor('g1'));
    expect(patch['email']).toBeNull();
    expect(patch['photo_url']).toBeNull();
  });

  it('keeps every FightBook row: the account stays signed in, and its blocks must hold', async () => {
    const { supabase, log } = makeSupabase();
    await new ErasureService(supabase).anonymiseGlobalPerson('g1');

    for (const table of [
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
    ]) {
      expect(log[table], table).toBeUndefined();
    }
  });

  it('wipes what a Workshop says about the person, and renames them there too (578)', async () => {
    const { supabase, log } = makeSupabase();
    const { counts } = await new ErasureService(supabase).anonymiseGlobalPerson('g1');

    // Aimed at the person's own lines only: a lost aim would rename every instructor.
    expect(log['workshop_instructors']!.ins).toEqual([['global_person_id', ['g1']]]);
    expect(log['workshop_instructors']!.updates).toEqual([
      { bio: null, affiliation: null, photo_url: null, display_name: pseudonymFor('g1') },
    ]);
    expect(counts).toHaveProperty('workshop_instructors');
  });
});

describe('ErasureService.recordErasure', () => {
  it('stores a hash, never the subject id', async () => {
    const { supabase, log } = makeSupabase();
    await new ErasureService(supabase).recordErasure('u1', 'account_deletion', { persons: 2 });

    const inserted = (log['erasure_log']!.updates[0] as { __insert: Record<string, unknown> })
      .__insert;
    expect(inserted['subject_hash']).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(inserted)).not.toContain('u1');
  });
});

describe('audit PII key census', () => {
  it('covers the keys the email-change writer masks by hand', () => {
    // person-email-change.service masks old_email/new_email at write time; the
    // erasure path must know the same keys for every writer that does not.
    expect(AUDIT_PII_KEYS.has('old_email')).toBe(true);
    expect(AUDIT_PII_KEYS.has('new_email')).toBe(true);
  });

  it('covers the profile columns a fighter merge copies into the audit row', () => {
    const snapshot = { source: { id: 'g1', gender_category: 'F', practicing_since_year: 2015 } };
    expect(scrubPii(snapshot, 0)).toEqual({
      source: { id: 'g1', gender_category: REDACTED, practicing_since_year: REDACTED },
    });
  });

  it('does not list name keys', () => {
    for (const key of ['given_name', 'family_name', 'display_name', 'name']) {
      expect(AUDIT_PII_KEYS.has(key), `${key} must not be scrubbed`).toBe(false);
    }
  });
});
