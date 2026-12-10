/**
 * Referee rule 8 keeps an out team's members busy at its forfeited Pool Matches (slice 8, Call 89;
 * hard rule 8): a status forfeit completes the bout with `end_reason: 'forfeit'` and removes no
 * commitment, as for an out Fighter. Lyon Blades are Anna and Bruno; Paris Fers are Dan.
 */
import { describe, expect, it } from 'vitest';
import { bout, inputs, ms, seat, unit } from './block-commitments.fixtures';
import { buildCommitments } from './event-commitments';

describe('an out team’s forfeited Pool Match', () => {
  it('still gives each named member a fight at the planned window', () => {
    const forfeited = bout('t1', '10:00', null, null, {
      redTeamId: 'team-lyon',
      blueTeamId: 'team-paris',
      status: 'completed',
      winnerTeamId: 'team-paris',
      endReason: 'forfeit',
    });
    const pool = unit({
      id: 'pool-t',
      name: 'Pool 1',
      tournamentName: 'Team Longsword',
      members: [seat('team-lyon', null, 'team'), seat('team-paris', null, 'team')],
      matches: [forfeited],
    });
    const lyonOnly = new Map([['team-lyon', ['anna', 'bruno']]]);

    const fights = buildCommitments(inputs([pool], { personIdsByTeam: lyonOnly })).filter(
      (c) => c.kind === 'fight',
    );

    expect(fights).toEqual(
      ['anna', 'bruno'].map((personId) => ({
        kind: 'fight',
        personId,
        matchId: 't1',
        groupId: 'pool-t',
        window: { startMs: ms('10:00'), endMs: ms('10:10') },
        label: 'Team Longsword · Pool 1',
      })),
    );
  });
});
