/**
 * `compositionCountsOf`'s fault (slice 7a T12 review M3): the rosters are read by the counted
 * Tournaments' ids, so a roster of another Tournament cannot come back. If one does, the count
 * says so aloud, as `compositionFor` does for a missing team, and never leaves the team out.
 * The roster read and the judge are doubled here: the real ones cannot answer such a roster.
 */
import { describe, expect, it, vi } from 'vitest';
import type { TeamRoster } from '../team-roster-read';
import { compositionCountsOf } from './composition-counts';
import type * as CompositionRead from './composition-read';

const elsewhere: TeamRoster = {
  teamId: 'lyon',
  tournamentId: 't-elsewhere',
  name: 'Lyon',
  slug: 'lyon',
  size: 2,
  seed: null,
  color: null,
  logoUrl: null,
  outStatus: null,
  members: [],
};

vi.mock('../team-roster-read', () => ({ teamRostersOf: vi.fn(async () => [elsewhere]) }));
vi.mock('./composition-read', async (actual) => ({
  ...(await actual<typeof CompositionRead>()),
  compositionsOf: vi.fn(
    async () => new Map([['lyon', { verdict: 'breaks', findings: [], rulesUnreadable: false }]]),
  ),
}));

describe('compositionCountsOf', () => {
  it('a roster of a Tournament it does not count is a fault, said aloud', async () => {
    const counting = compositionCountsOf({} as never, [
      { id: 't-team', entrant_kind: 'team', team_rules: [{ kind: 'size', max: 3 }] },
    ]);
    await expect(counting).rejects.toThrow("The team rules' counts hold no Tournament t-elsewhere");
  });
});
