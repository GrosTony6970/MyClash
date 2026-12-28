import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { LeaguesService } from './leagues.service';

/** The Leagues of the platform console: a viewer of the platform team saw an empty list. */
describe('the Leagues the platform team may list', () => {
  const listFor = (role: string | null) => {
    const db = mockSupabase({
      platform_roles: { rows: role ? [{ user_id: 'u-1', role }] : [] },
      leagues: { rows: [{ id: 'l-1', name: 'Classement 2026', season_year: 2026 }] },
      league_groups: { rows: [] },
      league_tournament_links: { rows: [] },
      league_rankings: { rows: [] },
      league_user_roles: { rows: [] },
      organization_members: { rows: [] },
    });
    return new LeaguesService(db as never, {} as never, {} as never).listManageable('u-1');
  };

  it.each(['platform_viewer', 'platform_admin', 'super_admin'])(
    'are all of them for %s',
    async (role) => {
      expect(await listFor(role)).toEqual([expect.objectContaining({ id: 'l-1' })]);
    },
  );

  it('are none for somebody with no role at all', async () => {
    expect(await listFor(null)).toEqual([]);
  });
});
