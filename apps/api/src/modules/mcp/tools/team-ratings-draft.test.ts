/**
 * `draft_team_ratings_refresh` (slice S9, ruling 1080.12) through the real owner of the ratings: how many
 * people, no rating of anybody, and why they are not read again.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { TeamWorld } from '../../organizer-ai-assistant/team-drafts.fixtures';
import { readableRatingsRefresh } from '../../organizer-ai-assistant/team-ratings-action';
import { resetWorld } from './draft-tools.test-helper';
import { expectGate, teamTool } from './team-drafts.test-helper';
import { draftTeamRatingsRefresh } from './team-ratings-draft';

const { drafted, refused } = teamTool(draftTeamRatingsRefresh, readableRatingsRefresh);

beforeEach(resetWorld);

const RULE = { kind: 'member_rating', max: 1600, unratedAs: 1000 };
const RULED: Partial<TeamWorld> = {
  tournament: { team_rules: [RULE] },
  rated: { marc: 1550, lea: 1500 },
};

describe('draft_team_ratings_refresh', () => {
  it('says how many people are on a team, the Reserves too, and gives no rating', async () => {
    expect(await drafted({}, RULED)).toEqual({
      kind: 'refresh_team_ratings',
      tournament: 'Team Open',
      members: 6,
    });
  });

  const REFUSED: [string, Partial<TeamWorld>, string][] = [
    [
      'no team rule on ratings',
      { ...RULED, tournament: { team_rules: [{ kind: 'club_same', min: 2 }] } },
      'This Tournament has no team rule on ratings, or no weapon, so MyClash takes no rating of its teams.',
    ],
    [
      'drawn Pools',
      { ...RULED, drawn: true },
      'The Pools or the bracket of this Tournament are drawn, so the ratings of its teams stay as they were.',
    ],
    [
      'HEMA Ratings never read on this server',
      { tournament: RULED.tournament!, lyon: withNumber() },
      'HEMA Ratings has not been read on this server yet, so there is nothing to read the ratings from: ' +
        'ask again later.',
    ],
    [
      'rules that cannot be read',
      { ...RULED, tournament: { team_rules: 'broken' } },
      'The stored team rules of this Tournament cannot be read: save new ones in MyClash to replace them.',
    ],
    [
      'nobody on a team',
      { ...RULED, lyon: { seats: [] }, paris: { seats: [] } },
      'Nobody is on a team of this Tournament yet.',
    ],
  ];
  it.each(REFUSED)('refuses with %s', async (_, over, words) => {
    expect(await refused({}, over)).toBe(words);
  });

  it('refuses at the gate as every draft of the teams', () => expectGate(refused, {}));
});

/** Lyon A with one member, who has a HEMA Ratings number. */
function withNumber(): NonNullable<TeamWorld['lyon']> {
  const persons = { given_name: 'Marc', family_name: 'Duval', hema_ratings_id: 'h-marc' };
  const slot = { id: 's-1', position: 1, person_id: 'p-marc', is_captain: false, retired_at: null };
  return { seats: [], over: { team_slots: [{ ...slot, persons }] } };
}
