import { describe, expect, it, vi } from 'vitest';
import { DRAFT_NOTE, tournamentStandings } from './tournament-standings';

/** Marie made her Pools a minute before, asked Claude for them, and heard that there were none. */
const caller = { userId: 'user-1', email: 'a@b.c', clientId: 'c' };
const eventRow = {
  id: 'event-1',
  name: 'FAL 2026',
  slug: 'fal-2026',
  status: 'published',
  organization_id: 'org-1',
  event_kind: 'real',
};

/** The public read of a Tournament that shows no Pool and no bracket, in `status`. */
function askedOf(status: string, pools: unknown[] = []) {
  const chain = {
    select: () => chain,
    eq: () => chain,
    maybeSingle: () => Promise.resolve({ data: eventRow, error: null }),
  };
  const getPoolStandings = vi.fn();
  const standings = {
    tournament: { id: 't-1', name: 'Longsword', status },
    pools,
    bracketSlots: [],
    swissRoundCount: 0,
    swissRoundsCompleted: 0,
  };
  const deps = {
    supabase: { service: { from: () => chain } },
    orgs: {},
    events: { getPublicTournamentStandings: () => Promise.resolve(standings) },
    poolStandings: { getPoolStandings },
  } as never;
  const answer = () => tournamentStandings('fal-2026', 'longsword', caller, deps);
  return { answer, getPoolStandings };
}

describe('tournament_standings with nothing to show', () => {
  it('a draft: the note says that its Pools and bracket are not shown, and where the bouts are', async () => {
    const { answer, getPoolStandings } = askedOf('draft');

    expect(await answer()).toEqual({
      tournament: { name: 'Longsword', status: 'draft' },
      note: DRAFT_NOTE,
      poolRound: null,
      pools: [],
      swiss: null,
      bracket: [],
    });
    expect(DRAFT_NOTE).toContain('not shown here until it is published');
    expect(DRAFT_NOTE).toContain(
      'find_matches gives its bouts, if its organiser lets you ask about it.',
    );
    // It never reads whether there are any: a member who is no organiser hears the same words.
    expect(getPoolStandings).not.toHaveBeenCalled();
  });

  it('a published Tournament with no Pools yet has no note: there are none', async () => {
    expect(await askedOf('published').answer()).not.toHaveProperty('note');
  });

  it('a Pool drawn and not fought yet says not_started, where the public page says in progress', async () => {
    const { answer, getPoolStandings } = askedOf('published', [{}]);
    const drawn = { poolName: 'Pool 1', round: 1, status: 'in_progress', started: false, rows: [] };
    getPoolStandings.mockResolvedValue({ columns: [], pools: [drawn] });

    expect(await answer()).toMatchObject({ pools: [{ name: 'Pool 1', status: 'not_started' }] });
  });
});
