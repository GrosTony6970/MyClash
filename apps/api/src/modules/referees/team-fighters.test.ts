import { describe, expect, it } from 'vitest';
import type { TeamRoster } from '../teams/team-roster-read';
import type { AssignmentBoardPool } from './assignment-board.service';
import {
  flagUncheckedUnits,
  teamFightersOf,
  teamIdsOf,
  teamMemberPersonsOf,
} from './team-fighters';

/**
 * Lyon Blades (2 Slots): Anna and Bruno on the Slots, Chloé the Reserve, all with a MyClash
 * profile. Paris Fers (2 Slots): Dan, and Eve whose Person has no Global Person.
 */
const member = (name: string, position: number | null, globalPersonId: string | null) => ({
  teamSlotId: `slot-${name}`,
  personId: `p-${name}`,
  position,
  captain: false,
  name,
  globalPersonId,
  hemaRatingsId: null,
});
const roster = (teamId: string, size: number, members: TeamRoster['members']): TeamRoster => ({
  teamId,
  tournamentId: 't-team',
  name: teamId,
  slug: teamId,
  size,
  seed: null,
  color: null,
  logoUrl: null,
  outStatus: null,
  members,
});
const LYON = roster('team-lyon', 2, [
  member('Anna', 1, 'g-anna'),
  member('Bruno', 2, 'g-bruno'),
  member('Chloé', null, 'g-chloe'),
]);
const PARIS = roster('team-paris', 2, [member('Dan', 1, 'g-dan'), member('Eve', 2, null)]);

const seat = (sideId: string, kind: 'individual' | 'team') => ({
  sideId,
  kind,
  registrationId: kind === 'team' ? null : sideId,
  personId: kind === 'team' ? null : `g-${sideId}`,
  personName: sideId,
  clubLabel: null,
  colour: null,
  logoUrl: null,
});
const bout = (id: string, red: string | null, blue: string | null) => ({
  id,
  scheduledAt: null,
  durationMinutes: 5,
  liceId: null,
  redRegistrationId: null,
  blueRegistrationId: null,
  redTeamId: red,
  blueTeamId: blue,
});
const unit = (id: string, over: Partial<AssignmentBoardPool> = {}): AssignmentBoardPool => ({
  id,
  name: id,
  tournamentId: 't-team',
  tournamentName: 'Team Longsword',
  liceId: null,
  scheduledStart: null,
  scheduledEnd: null,
  kind: 'pool',
  members: [],
  matches: [],
  roleSlots: [],
  ...over,
});

describe('teamFightersOf', () => {
  it('maps each team to the Global Person of every member, the Reserve included', () => {
    expect(teamFightersOf(['team-lyon'], [LYON]).personIdsByTeam).toEqual(
      new Map([['team-lyon', ['g-anna', 'g-bruno', 'g-chloe']]]),
    );
  });

  it('leaves out a member with no Global Person, never as a blank, and marks the team', () => {
    const { personIdsByTeam, uncheckedTeamIds } = teamFightersOf(
      ['team-lyon', 'team-paris'],
      [LYON, PARIS],
    );
    expect(personIdsByTeam.get('team-paris')).toEqual(['g-dan']);
    expect(uncheckedTeamIds).toEqual(new Set(['team-paris']));
  });

  it('marks a team with a Slot nobody is named on', () => {
    const short = roster('team-oslo', 3, [member('Ola', 1, 'g-ola')]);
    expect(teamFightersOf(['team-oslo'], [short]).uncheckedTeamIds).toEqual(new Set(['team-oslo']));
  });

  // Rome was deleted after the board read its bouts: the roster read does not return it.
  it('marks a team the roster read did not return, and maps it to nobody', () => {
    const { personIdsByTeam, uncheckedTeamIds } = teamFightersOf(
      ['team-lyon', 'team-rome'],
      [LYON],
    );
    expect(uncheckedTeamIds).toEqual(new Set(['team-rome']));
    expect(personIdsByTeam.has('team-rome')).toBe(false);
  });
});

describe('teamMemberPersonsOf', () => {
  it('lists each named member by Global Person, a Reserve too, and leaves out one with none', () => {
    expect(teamMemberPersonsOf([LYON, PARIS])).toEqual([
      { teamId: 'team-lyon', personId: 'g-anna', personName: 'Anna' },
      { teamId: 'team-lyon', personId: 'g-bruno', personName: 'Bruno' },
      { teamId: 'team-lyon', personId: 'g-chloe', personName: 'Chloé' },
      { teamId: 'team-paris', personId: 'g-dan', personName: 'Dan' },
    ]);
  });
});

describe('flagUncheckedUnits', () => {
  const unchecked = {
    teamIds: new Set(['team-paris']),
    registrationIds: new Set(['reg-eve']),
  };

  it('marks a Pool with an unchecked team on a seat, and not a Pool of checked teams', () => {
    const [paris, lyon] = flagUncheckedUnits(
      [
        unit('pool-1', { members: [seat('team-paris', 'team'), seat('team-oslo', 'team')] }),
        unit('pool-2', { members: [seat('team-lyon', 'team'), seat('team-rome', 'team')] }),
      ],
      unchecked,
    );
    expect(paris?.uncheckedFighters).toBe(true);
    expect(lyon).not.toHaveProperty('uncheckedFighters');
  });

  it('marks a bracket bout with an unchecked team on a side, and not one of checked teams', () => {
    const [paris, lyon] = flagUncheckedUnits(
      [
        unit('match-qf1', { kind: 'bracket', matches: [bout('qf1', 'team-lyon', 'team-paris')] }),
        unit('match-qf2', { kind: 'bracket', matches: [bout('qf2', 'team-lyon', null)] }),
      ],
      unchecked,
    );
    expect(paris?.uncheckedFighters).toBe(true);
    expect(lyon).not.toHaveProperty('uncheckedFighters');
  });

  // Eve was entered by an import that made her no profile: MyClash cannot see that she also referees.
  it('marks a Pool, and a bout, of a Fighter with no Global Person', () => {
    const eve = { ...seat('reg-eve', 'individual'), personId: null };
    const fought = { ...bout('sw-1', null, null), blueRegistrationId: 'reg-eve' };
    const marked = flagUncheckedUnits(
      [
        unit('pool-a', { members: [seat('reg-anna', 'individual'), eve] }),
        unit('match-sw1', { kind: 'swiss', matches: [fought] }),
      ],
      unchecked,
    );
    expect(marked.map((u) => u.uncheckedFighters)).toEqual([true, true]);
  });

  it('leaves a unit of known Fighters as it is', () => {
    const open = unit('pool-a', { members: [seat('reg-anna', 'individual')] });
    expect(flagUncheckedUnits([open], unchecked)).toEqual([open]);
  });
});

describe('teamIdsOf', () => {
  it("lists a unit's teams once, from its seats and its bouts' sides", () => {
    expect(
      teamIdsOf({
        members: [seat('team-lyon', 'team'), seat('reg-anna', 'individual')],
        matches: [bout('t1', 'team-lyon', 'team-paris'), bout('t2', null, null)],
      }),
    ).toEqual(['team-lyon', 'team-paris']);
  });
});
