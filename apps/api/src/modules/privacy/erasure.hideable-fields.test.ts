import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { VISIBILITY_FIELDS } from '../fighters/public-visibility';
import { ErasureService } from './erasure.service';

/** Every table an erasure touches, each empty. */
const TABLES = [
  'global_persons',
  'persons',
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
  'audit_log',
];

function erasure() {
  const supabase = mockSupabase(
    // Canned: the audit read filters with `contains`, which the seeded double does not model.
    Object.fromEntries(TABLES.map((table) => [table, { data: [], error: null }])),
    { fightbook_flags_erase: () => ({ data: { deleted: 0, cleared: 0 }, error: null }) },
  );
  const account = { ok: true, status: 200, data: { id: 'u1' }, detail: null };
  const getAuthAdminUser = async () => account;
  const service = new ErasureService({ ...supabase, getAuthAdminUser } as never);
  return { service, writes: supabase.writes };
}

const ERASURES = [
  {
    name: 'redactSubject',
    run: (service: ErasureService) => service.redactSubject('u1'),
    // The roster rows it reaches: those the account has claimed.
    rosterRows: ['claimed_by_user_id', 'u1'],
  },
  {
    name: 'anonymiseGlobalPerson',
    run: (service: ErasureService) => service.anonymiseGlobalPerson('g1'),
    // Those linked to the profile.
    rosterRows: ['global_person_id', 'g1'],
  },
];

describe('what a Fighter may hide is erased', () => {
  // Every column behind a choice of the Fighter's public profile. Erasure nulls it: what the
  // Fighter may hide describes the person; the public route hides an erased profile, but the
  // super-admin list, the Event rosters and the exports read the columns.
  const HIDEABLE = Object.values(VISIBILITY_FIELDS).flatMap((field) => [...field.columns]);
  it.each(ERASURES)('$name nulls each such column of the profile', async ({ run }) => {
    const { service, writes } = erasure();
    await run(service);

    expect(HIDEABLE).toContain('gender_category');
    const profile = writes.filter((w) => w.table === 'global_persons');
    expect(profile).toHaveLength(1);
    expect(profile[0]!.row).toMatchObject(
      Object.fromEntries(HIDEABLE.map((column) => [column, null])),
    );
  });

  it.each(ERASURES)(
    '$name nulls the HEMA Ratings id, the gender category and the birth date of the roster rows it reaches',
    async ({ run, rosterRows }) => {
      const { service, writes } = erasure();
      await run(service);

      const roster = writes.filter((w) => w.table === 'persons');
      expect(roster).toHaveLength(1);
      expect(roster[0]!.row).toMatchObject({
        gender_category: null,
        date_of_birth: null,
        // Ruling 1260: it names her on a public site.
        hema_ratings_id: null,
      });
      expect(roster[0]!.filters.map((f) => f.args)).toEqual([rosterRows]);
    },
  );
});

describe('the short text of the big screen is erased (0359, ruling 1825)', () => {
  it.each(ERASURES)(
    "$name nulls the Fighter's own, and the organiser's on her roster rows",
    async ({ run }) => {
      const { service, writes } = erasure();
      await run(service);

      for (const table of ['global_persons', 'persons']) {
        const written = writes.filter((w) => w.table === table);
        expect(written, table).toHaveLength(1);
        expect(written[0]!.row, table).toHaveProperty('presentation_text', null);
      }
    },
  );
});
