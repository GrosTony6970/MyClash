import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { blindApplies } from './blind-orders';

/**
 * The Start asks the Orders blind (slice 5) when the Tournament's switch is on and both sides have
 * a named member (ruling 723: a side with nobody named is never asked).
 */
const blind = (over: Partial<MatchInfo> = {}): MatchInfo => ({
  ...TEAM_BOUT,
  blindLineUp: true,
  ...over,
});

describe('blindApplies', () => {
  it('asks blind on a team bout of a blind Tournament, both sides named', () => {
    expect(blindApplies(blind())).toBe(true);
  });

  it.each([
    ['the switch off', { blindLineUp: false }],
    ['the switch not known (no summary yet)', { blindLineUp: undefined }],
  ])('does not with %s', (_, over) => {
    expect(blindApplies(blind(over))).toBe(false);
  });

  it('does not on a bout of Fighters', () => {
    const individual = blind({
      redRegistrationId: 'red-1',
      blueRegistrationId: 'blue-1',
      redTeamId: null,
      blueTeamId: null,
      redTeam: null,
      blueTeam: null,
    });

    expect(blindApplies(individual)).toBe(false);
  });

  it.each([
    ['blue names nobody', { blueTeam: { size: 3, members: [] } }],
    ['blue’s members are not known', { blueTeam: 'unknown' as const }],
    ['blue is no team yet', { blueTeamId: null, blueTeam: null }],
  ])('does not when %s', (_, over) => {
    expect(blindApplies(blind(over))).toBe(false);
  });
});
