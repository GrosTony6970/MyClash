/**
 * The Event's Clubs page lists each Club's members. A profile that is erased, merged into another
 * or deleted is no member: its row keeps the Club, and the page showed it.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventsService } from './events.service';

const GONE_AT = '2026-11-30T10:00:00Z';
const profile = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  club_id: 'club-1',
  given_name: id,
  family_name: 'X',
  claimed_by_user_id: null,
  ...over,
});

function page() {
  const db = mockSupabase({
    events: { rows: [{ id: 'event-1', organization_id: 'org-1', status: 'published' }] },
    organization_members: {
      rows: [{ organization_id: 'org-1', user_id: 'u-caller', role: 'scorekeeper' }],
    },
    platform_roles: { rows: [] },
    clubs: { rows: [{ id: 'club-1', name: 'Lyon AMHE', archived_at: null }] },
    persons: {
      rows: [
        {
          id: 'p-erased',
          event_id: 'event-1',
          club_id: 'club-1',
          given_name: 'Deleted',
          family_name: 'Fighter',
          claim_status: 'unclaimed',
          global_person_id: 'gp-erased',
        },
      ],
    },
    global_persons: {
      rows: [
        profile('gp-carol'),
        profile('gp-erased', { account_deleted_at: GONE_AT }),
        profile('gp-merged', { merged_into_id: 'gp-carol' }),
        profile('gp-deleted', { deleted_at: GONE_AT }),
      ],
    },
  });
  const orgs = new OrganizationsService(db as never);
  return { db, events: new EventsService(db as never, orgs, {} as never, {} as never) };
}

describe("the members of the Event's Clubs", () => {
  it('are live profiles, and the people of the Event itself', async () => {
    const { db, events } = page();

    const [club] = await events.listEventClubs('event-1', { scope: 'all' }, 'u-caller');

    // The Event row of the erased profile stays the Event's: its name was erased with the profile.
    expect(club!.fighters.map((f) => [f.id, f.inEvent])).toEqual([
      ['gp-carol', false],
      ['p-erased', true],
    ]);
    expect(selectsFor(db.from, 'global_persons')).toEqual([
      'id, club_id, given_name, family_name, claimed_by_user_id',
    ]);
    expect(filtersFor(db.from, 'global_persons', 'in')).toEqual([['club_id', ['club-1']]]);
    expect(filtersFor(db.from, 'global_persons', 'is')).toEqual([
      ['deleted_at', null],
      ['merged_into_id', null],
      ['account_deleted_at', null],
    ]);
  });
});
