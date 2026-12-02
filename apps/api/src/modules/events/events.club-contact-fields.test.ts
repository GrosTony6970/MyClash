/**
 * The Event's Clubs page lists each Club's people with their email. It opens for a scorekeeper, so it
 * asks who may read contact fields, as the other lists of an Event's people do (rulings 1259, 1267).
 */
import type { OrgRole } from '@myclash/types';
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventsService } from './events.service';

const EVENT = 'event-1';

async function clubsFor(role: OrgRole, platformRole?: string) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', status: 'published' }] },
    organization_members: { rows: [{ organization_id: 'org-1', user_id: 'u-caller', role }] },
    platform_roles: { rows: platformRole ? [{ user_id: 'u-caller', role: platformRole }] : [] },
    clubs: { rows: [{ id: 'club-1', name: 'Lyon AMHE', archived_at: null }] },
    persons: {
      rows: [
        {
          id: 'p-bob',
          event_id: EVENT,
          club_id: 'club-1',
          given_name: 'Bob',
          family_name: 'B',
          email: 'bob@example.test',
          claim_status: 'unclaimed',
          claimed_by_user_id: null,
          global_person_id: null,
        },
        {
          id: 'p-carol',
          event_id: 'event-elsewhere',
          club_id: 'club-1',
          email: 'carol@example.test',
          claimed_by_user_id: 'u-carol',
        },
      ],
    },
    global_persons: {
      rows: [
        {
          id: 'gp-carol',
          club_id: 'club-1',
          given_name: 'Carol',
          family_name: 'C',
          claimed_by_user_id: 'u-carol',
        },
      ],
    },
  });
  const orgs = new OrganizationsService(db as never);
  const events = new EventsService(db as never, orgs, {} as never, {} as never);
  const [club] = await events.listEventClubs(EVENT, { scope: 'all' }, 'u-caller');
  return {
    people: club!.fighters.map((f) => [f.givenName, f.familyName, f.email]),
    reads: selectsFor(db.from, 'persons'),
  };
}

describe("the people of the Event's Clubs, by club role", () => {
  it.each(['scorekeeper', 'referee', 'workshop_lead'] as const)(
    '%s reads their names, and no email is looked for',
    async (role) => {
      const { people, reads } = await clubsFor(role);
      expect(people).toEqual([
        ['Carol', 'C', ''],
        ['Bob', 'B', ''],
      ]);
      expect(reads).toEqual([
        'id, given_name, family_name, club_id, claim_status, global_person_id',
      ]);
    },
  );

  it.each([
    ['editor', undefined],
    ['admin', undefined],
    ['owner', undefined],
    ['scorekeeper', 'super_admin'],
  ] as const)('%s %s reads their emails too', async (role, platformRole) => {
    const { people, reads } = await clubsFor(role, platformRole);
    expect(reads).toEqual([
      'id, given_name, family_name, email, club_id, claim_status, global_person_id',
      'claimed_by_user_id, email',
    ]);
    expect(people).toEqual([
      ['Carol', 'C', 'carol@example.test'],
      ['Bob', 'B', 'bob@example.test'],
    ]);
  });
});
