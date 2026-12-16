import { describe, expect, it } from 'vitest';
import { ANONYMOUS_USER_ID } from '../../common/auth/request-user';
import type { PublicReader } from '../../common/auth/competition-visibility';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { LiveStateService } from './live-state.service';

/**
 * A published Event runs a Tournament its organisers have not published yet (ruling 90). Its bouts
 * stay off the public board; so does its programme block, which names it ("Longsword — Pools",
 * and since S4 its `competitionName`). The programme read already left it out (ruling 129); the
 * live page now does too. The club's members and the Event's staff still see it.
 */
const EVENT_ID = '11111111-1111-4111-8111-111111111111';
const T_DRAFT = '22222222-2222-4222-8222-222222222222';

function board() {
  const db = mockSupabase({
    events: {
      rows: [
        {
          id: EVENT_ID,
          start_date: new Date().toISOString(),
          timezone: null,
          status: 'published',
          organization_id: 'org-1',
        },
      ],
    },
    tournaments: { rows: [{ id: T_DRAFT, event_id: EVENT_ID, status: 'draft' }] },
    lices: { rows: [{ id: 'l1', event_id: EVENT_ID, name: 'Piste 1', sort_order: 0 }] },
    // All day long: it is the current block whatever the hour the test runs.
    event_programme_blocks: {
      rows: [
        {
          id: 'bar-draft',
          event_id: EVENT_ID,
          day_index: 0,
          sort_order: 0,
          block_type: 'competition',
          label: 'Longsword — Pools',
          competition_id: T_DRAFT,
          competition_phase: 'pool',
          competition_round: 1,
          lice_count: 1,
          start_time: '00:00:00',
          end_time: '23:59:00',
          tournaments: { name: 'Longsword' },
        },
      ],
    },
    phases: { rows: [] },
    matches: { rows: [] },
    organization_members: {
      rows: [{ organization_id: 'org-1', user_id: 'u-member', role: 'read_only' }],
    },
    event_staff_accounts: { rows: [] },
  });
  const live = new LiveStateService(db as never, new OrganizationsService(db as never));
  return (reader: PublicReader) => live.getLiveState(EVENT_ID, reader);
}

describe("the live page and a hidden Tournament's block", () => {
  it('leaves it out for a projector with no login and for a stranger', async () => {
    for (const userId of [ANONYMOUS_USER_ID, 'u-stranger']) {
      const state = await board()({ userId, staff: null });
      expect(state.currentBlock, userId).toBeNull();
    }
  });

  it("shows it to the club's member", async () => {
    const state = await board()({ userId: 'u-member', staff: null });
    expect(state.currentBlock).toMatchObject({ id: 'bar-draft', competitionName: 'Longsword' });
  });
});
