/**
 * `draft_team_delete` (slice S9) through the real owner of the teams: who is on the team and what it leaves,
 * and why a team is not deleted.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { readableTeamDelete } from '../../organizer-ai-assistant/team-delete-action';
import { LYON_A } from '../../organizer-ai-assistant/team-drafts.fixtures';
import { resetWorld } from './draft-tools.test-helper';
import { draftTeamDelete } from './team-delete-draft';
import { expectGate, teamTool } from './team-drafts.test-helper';

const { drafted, refused } = teamTool(draftTeamDelete, readableTeamDelete);

beforeEach(resetWorld);

const MATCH = { id: 'm-1', red_team_id: LYON_A, blue_team_id: 'x', status: 'scheduled' };

describe('draft_team_delete', () => {
  it('names who is on the team and the Pools it leaves', async () => {
    const over = {
      lyon: { seats: ['marc', 'jeanLyon'] as const, reserves: ['anna'] as const },
      pools: ['Pool 2'],
    };
    expect(await drafted({ team: ' lyon a ' }, over as never)).toEqual({
      kind: 'delete_team',
      tournament: 'Team Open',
      team: 'Lyon A',
      members: [
        { name: 'Marc Duval' },
        { name: 'Jean Martin', club: 'Lyon AMHE' },
        { name: 'Anna Costa' },
      ],
      pools: ['Pool 2'],
    });
  });

  // Null is what the page reads as "a Pool whose name cannot be shown"; an empty name says nothing.
  it('a Pool whose name cannot be shown is null, and still counted', async () => {
    // The owner gives them in name order.
    const pools = ['Pool 2', 'team@example.org'];
    expect(await drafted({ team: 'Lyon A' }, { pools })).toMatchObject({ pools: ['Pool 2', null] });
  });

  it('says that the team is out', async () => {
    const over = { lyon: { seats: [], over: { out_status: 'disqualified' } } };
    expect(await drafted({ team: 'Lyon A' }, over)).toMatchObject({ out: 'disqualified' });
  });

  it('refuses a team that a Match names, and sends to taking it out', async () => {
    expect(await refused({ team: 'Lyon A' }, { matches: [MATCH] })).toBe(
      'A Match or the bracket names Lyon A, so it cannot be deleted. Take it out of the Tournament ' +
        'instead (draft_team_out): it then stays in the results, marked.',
    );
  });

  it('never sends a team that is out already to be taken out', async () => {
    const lyon = { seats: [], over: { out_status: 'withdrawn' } };
    expect(await refused({ team: 'Lyon A' }, { matches: [MATCH], lyon })).toBe(
      'A Match or the bracket names Lyon A, so it cannot be deleted. It is out of the Tournament ' +
        'already, and it stays in its results.',
    );
  });

  it('a name that is no team’s: the teams there are, and nothing about making one', async () => {
    expect(await refused({ team: 'Lyon' })).toBe('No team Lyon here. Its teams: Lyon A, Paris B.');
  });

  it('refuses at the gate as every draft of the teams', () =>
    expectGate(refused, { team: 'Lyon A' }));
});
