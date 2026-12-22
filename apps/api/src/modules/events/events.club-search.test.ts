/**
 * The Clubs search of an Event's page puts the typed text into a database filter. A `,` in the
 * text ended the filter early, so `Lyon, AMHE` failed, and a crafted text could add a filter of its
 * own (old-code review finding B1). The three other searches clean the text first; so does this one.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventsService } from './events.service';

const EVENT = 'event-1';

async function clubFiltersFor(q: string) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', status: 'published' }] },
    organization_members: {
      rows: [{ organization_id: 'org-1', user_id: 'u-caller', role: 'admin' }],
    },
    platform_roles: { rows: [] },
    clubs: { rows: [{ id: 'club-1', name: 'Lyon AMHE', archived_at: null }] },
    persons: { rows: [] },
    global_persons: { rows: [] },
  });
  const orgs = new OrganizationsService(db as never);
  const events = new EventsService(db as never, orgs, {} as never, {} as never);
  await events.listEventClubs(EVENT, { scope: 'all', q }, 'u-caller');
  return filtersFor(db.from, 'clubs', 'or');
}

describe("the Clubs search of an Event's page", () => {
  it('drops the characters that would end or extend the filter', async () => {
    expect(await clubFiltersFor('Lyon, AMHE')).toEqual([
      ['name.ilike.%Lyon AMHE%,abbreviation.ilike.%Lyon AMHE%'],
    ]);
    expect(await clubFiltersFor('x%,id.not.is.null')).toEqual([
      ['name.ilike.%x%id.not.is.null%,abbreviation.ilike.%x%id.not.is.null%'],
    ]);
  });

  it('adds no filter for a text that is only such characters', async () => {
    expect(await clubFiltersFor(' ,() ')).toEqual([]);
  });
});
