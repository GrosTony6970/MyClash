/**
 * An acceptance on a new team with nobody on it (`TeamRostersService.check`): refused, never dropped, and
 * after every team of the list that breaks a rule.
 */
import { describe, expect, it } from 'vitest';
import {
  BROKEN,
  changed,
  checking,
  FROM_ONE_CLUB,
  made,
  people,
  SHOWN,
  WORLD,
} from './team-rosters.fixtures';
import { LYON, setup, shown, T, USER } from './teams.members.composition.fixtures';

const ONE_CLUB = { ...WORLD, tournament: { team_rules: [FROM_ONE_CLUB] } };
const nobody = { code: 'team_accept_nobody', params: { team: 'Tours' } };

describe('an acceptance on a new team with nobody on it', () => {
  it.each([
    ['no roster', {}],
    ['a roster that names nobody', { roster: people([]) }],
  ])('%s: refused', async (_, over) => {
    expect(await checking(ONE_CLUB, [made('Tours', { ...over, accept: [SHOWN] })])).toMatchObject(
      nobody,
    );
  });

  it('that breaks a rule with no one on it: the acceptance is judged as for any team', async () => {
    // Two seats never hold three people of one Club.
    const team = made('Tours', { size: 2, roster: people([]) });
    const refusal = await checking(ONE_CLUB, [team]);
    expect(refusal).toMatchObject({ code: 'team_composition', teams: [{ team: 'Tours' }] });
    const accept = [shown('club_same', { best: 0, min: 3 })];
    const { teams } = await setup(ONE_CLUB).rosters.check(T, [{ ...team, accept }], USER);
    expect(teams[0]!.accepts).toMatchObject([{ kind: 'club_same', status: 'breaks' }]);
  });

  it('hides no team that breaks a rule: its own size, and another team', async () => {
    const tournament = { team_rules: [{ kind: 'size', min: 3, max: 5 }, FROM_ONE_CLUB] };
    const refusal = await checking({ ...WORLD, tournament }, [
      made('Tours', { size: 2, accept: [SHOWN] }),
      changed(WORLD, LYON, people(['anna', 'ben', 'hugo'])),
    ]);
    expect(refusal).toMatchObject({
      code: 'team_composition',
      teams: [
        { team: 'Tours', findings: [{ kind: 'size' }] },
        { team: 'Lyon', findings: [{ kind: 'club_same' }] },
      ],
    });
  });

  it('nor does an acceptance alone that no longer fits a stored team', async () => {
    const refusal = await checking(BROKEN, [
      { teamId: LYON, accept: [SHOWN] },
      made('Tours', { roster: people(['david', 'hugo', 'eva']) }),
    ]);
    expect(refusal).toMatchObject({ code: 'team_composition', teams: [{ team: 'Tours' }] });
  });
});
