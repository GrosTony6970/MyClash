/**
 * "Download my data" holds only what is surely the account's (operator ruling 1276): the Event rows
 * it claims, or that are linked to its profile and carry its verified address, the reach of its
 * erasure (ruling 1269, `findReach`). A row linked to her profile by a name and a Club alone may
 * be a namesake's.
 *
 * The story: Eve has an account, her address confirmed, and claims her profile and her roster row
 * at the Lyon Open. Her namesake, in the same Club, has no account: tier 3 linked his roster row to
 * Eve's profile. He used a guest pass there (a first IP address and a browser string), and is
 * registered and on a team. Eve's file holds her own rows, and none of his. A row an organiser
 * added for Eve with her address, and linked to her profile, is hers too.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { SubjectExportService, type SubjectAnchors } from './subject-export.service';
import { SUBJECT_EXPORT_TABLES } from './subject-export.tables';

const roster = (id: string, over: object) => ({
  id,
  global_person_id: 'gp-eve',
  claimed_by_user_id: null,
  email: null,
  ...over,
});

const db = mockSupabase({
  global_persons: { rows: [{ id: 'gp-eve', claimed_by_user_id: 'u-eve', merged_into_id: null }] },
  persons: {
    rows: [
      roster('p-eve', { claimed_by_user_id: 'u-eve' }),
      roster('p-namesake', {}),
      roster('p-eve-added', { email: 'Eve.Martin@Example.com' }),
    ],
  },
  guest_sessions: {
    rows: [
      { id: 'g-eve', person_id: 'p-eve', ip_first_seen: '192.0.2.1' },
      { id: 'g-namesake', person_id: 'p-namesake', ip_first_seen: '198.51.100.7' },
    ],
  },
  registrations: {
    rows: [
      { id: 'r-eve', person_id: 'p-eve' },
      { id: 'r-namesake', person_id: 'p-namesake' },
    ],
  },
  team_slots: { rows: [{ id: 's-namesake', team_id: 't-lyon', person_id: 'p-namesake' }] },
  referee_assignments: { rows: [] },
  matches: { rows: [{ id: 'm-lyon', red_team_id: 't-lyon', scorekeeper_user_id: null }] },
});

const account = {
  ok: true,
  status: 200,
  data: { id: 'u-eve', email: 'eve.martin@example.com', email_confirmed_at: '2026-01-01' },
  detail: null,
};
const service = new SubjectExportService({
  ...db,
  getAuthAdminUser: async () => account,
} as never);
const internals = service as unknown as {
  resolveAnchors: (uid: string) => Promise<SubjectAnchors>;
  fetchDirect: (table: string, spec: unknown, anchors: SubjectAnchors) => Promise<{ id: string }[]>;
};

describe("Eve's data download (ruling 1276)", () => {
  it('reaches her claimed row and the row with her verified address, not her namesake’s', async () => {
    const anchors = await internals.resolveAnchors('u-eve');
    expect(anchors.globalPersonIds).toEqual(['gp-eve']);
    expect([...anchors.personIds].sort()).toEqual(['p-eve', 'p-eve-added']);
    expect(anchors.registrationIds).toEqual(['r-eve']);
    // His team's bouts are not hers either.
    expect(anchors.matchIds).toEqual([]);
    // The reach is the erasure's: the linked rows no account claims, read with their address.
    expect(selectsFor(db.from, 'persons')).toContain('id, email');
    expect(filtersFor(db.from, 'persons', 'is')).toContainEqual(['claimed_by_user_id', null]);
  });

  it('holds her Event rows themselves, the one added with her address too, and not his', async () => {
    const anchors = await internals.resolveAnchors('u-eve');
    const rows = await internals.fetchDirect('persons', SUBJECT_EXPORT_TABLES['persons'], anchors);
    expect(rows.map((row) => row.id).sort()).toEqual(['p-eve', 'p-eve-added']);
  });

  it('holds her guest-pass device data, and not his', async () => {
    const anchors = await internals.resolveAnchors('u-eve');
    const rows = await internals.fetchDirect(
      'guest_sessions',
      SUBJECT_EXPORT_TABLES['guest_sessions'],
      anchors,
    );
    expect(rows.map((row) => row.id)).toEqual(['g-eve']);
  });
});
