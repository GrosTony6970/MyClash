/**
 * A team or a Tournament that is no more: every door of the teams answers a 404 with a code, and no raw
 * id in its words, as a draft keeps them and a person may read them. A delete that took no row is that
 * 404 too, never a success.
 */
import { describe, expect, it } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { readTeamOut } from './team-out';
import { teamMembersRefusal } from './team-member-refusals';
import { TeamsService } from './teams.service';
import {
  asRead,
  bodyOf,
  LYON,
  NANTES,
  OTHER,
  rejectionOf,
  setup,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const WORLD: World = { teams: [{ id: LYON, size: 3, seats: ['anna'] }] };
const TEAM_GONE = { code: 'team_not_found', message: 'This team no longer exists.' };
const TOURNAMENT_GONE = {
  code: 'tournament_not_found',
  message: 'This Tournament no longer exists.',
};
const BODY = asRead(WORLD, LYON, bodyOf(3, ['ben']));
const LOGO = { originalname: 'logo.png' } as never;
type Doors = ReturnType<typeof setup>;

describe('a 404 of a team door names no id', () => {
  it.each<[string, (doors: Doors) => Promise<unknown>, object]>([
    ['a save', ({ teams }) => teams.update(T, NANTES, { name: 'Nice' }), TEAM_GONE],
    ['a roster', ({ teams }) => teams.replaceMembers(T, NANTES, BODY, USER), TEAM_GONE],
    ['a logo', ({ teams }) => teams.uploadLogo(T, NANTES, LOGO), TEAM_GONE],
    ['a delete', ({ teams }) => teams.remove(T, NANTES), TEAM_GONE],
    ['the check of a delete', ({ teams }) => teams.checkRemove(T, NANTES), TEAM_GONE],
    ['a team of another Tournament', ({ teams }) => teams.remove(OTHER, LYON), TEAM_GONE],
    [
      '"Accept as it is"',
      ({ composition }) =>
        composition.accept(T, NANTES, { findings: [], expected: BODY.expected }, USER),
      TEAM_GONE,
    ],
    ['Take out', ({ db }) => readTeamOut(db as never, T, NANTES), TEAM_GONE],
    ['a new team', ({ teams }) => teams.create(OTHER, { name: 'Nice' }), TOURNAMENT_GONE],
  ])('%s', async (_, call, body) => {
    const error = await rejectionOf(call(setup(WORLD)));
    expect(error).toMatchObject({ status: 404, response: body });
  });

  it('a team deleted under its roster save', async () => {
    const save = { db: {} as never, tournamentId: T, teamId: LYON, personIds: [] };
    const gone = { code: '23514', message: 'team_not_found: the team no longer exists' };
    const error = await teamMembersRefusal(save, gone);
    expect(error).toMatchObject({ status: 404, response: TEAM_GONE });
  });
});

describe('a delete that took nothing', () => {
  const deleting = (answered: Array<{ id: string }>) => {
    const lyon = { id: LYON, tournament_id: T, name: 'Lyon', slug: 'lyon', size: 3 };
    const db = mockSupabase({
      teams: [
        { data: lyon, error: null },
        { data: answered, error: null },
      ],
      matches: { rows: [] },
      bracket_slots: { rows: [] },
    });
    return { db, removed: new TeamsService(db as never, {} as never).remove(T, LYON) };
  };

  it('is a 404: another organiser deleted the team since it was read', async () => {
    expect(await rejectionOf(deleting([]).removed)).toMatchObject({
      status: 404,
      response: TEAM_GONE,
    });
  });

  it('asks for the row it took', async () => {
    const { db, removed } = deleting([{ id: LYON }]);
    await removed;
    expect(selectsFor(db.from, 'teams')).toContain('id');
    expect(writesTo(db, 'teams').map((write) => write.op)).toEqual(['delete']);
  });
});
