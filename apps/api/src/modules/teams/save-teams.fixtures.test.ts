/**
 * The double of `save_teams` refuses what the real function refuses (0344), with its code and its words:
 * each line below was read from a replay of the migrations. Without these, a caller that sends such a list
 * reads green. The real function's own cases are the cascade probe's.
 */
import { describe, expect, it } from 'vitest';
import { changed, made, people, refusalOf, WORLD } from './team-rosters.fixtures';
import {
  asRead,
  bodyOf,
  LYON,
  P,
  setup,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const seat = (personId: string, position: number, is_captain = false) => ({
  person_id: personId,
  position,
  is_captain,
});
const LYONS = [seat(P.anna, 1), seat(P.ben, 2), seat(P.chloe, 3)];
const EXPECTED = { size: 3, members: LYONS };
const lyon = (members: unknown, over = {}) => ({
  id: LYON,
  size: 3,
  members,
  expected: EXPECTED,
  ratings: [],
  accepts: [],
  ...over,
});
const tours = { name: 'Tours', slug: 'tours', size: 3 };

const REFUSED: Array<[string, Record<string, unknown>, string, string]> = [
  ['a new team of 11 with nobody', { ...tours, size: 11 }, '23514', 'teams_size_range'],
  [
    'a new team of 11 with an empty roster',
    { ...tours, size: 11, members: [] },
    '23514',
    'teams_size_range',
  ],
  ['a new team with no size', { ...tours, size: undefined }, '23502', 'column "size"'],
  ['a stored team made of size 0', lyon([], { size: 0 }), '23514', 'teams_size_range'],
  ['a stored team made of size 11', lyon([], { size: 11 }), '23514', 'team_members_cap:'],
  ['a stored team’s roster with no size', lyon([], { size: null }), '23502', 'column "size"'],
  ['a new team with a blank name', { ...tours, name: '  ' }, '23514', 'teams_name_filled'],
  ['a new team with no name', { ...tours, name: undefined }, '23502', 'column "name"'],
  ['a name of 121 characters', { id: LYON, name: 'x'.repeat(121) }, '23514', 'teams_name_filled'],
  ['a stored team renamed to nothing', { id: LYON, name: null }, '23502', 'column "name"'],
  ['members that are null', lyon(null), '22023', 'on a non-array'],
  ['a new team whose members are null', { ...tours, members: null }, '22023', 'on a non-array'],
  [
    'two Captains',
    lyon([seat(P.anna, 1, true), seat(P.ben, 2, true)]),
    '23505',
    'team_slots_one_captain',
  ],
];

describe('the double of save_teams', () => {
  it.each(REFUSED)('%s: refused, and nothing is written', async (_, element, code, words) => {
    const { db, tables } = setup(WORLD);
    const before = structuredClone(tables.teams);
    // The one before it in the list is written first, and taken back.
    const sent = {
      p_tournament_id: T,
      p_teams: [{ ...tours, name: 'Metz', slug: 'metz' }, element],
    };
    const { error } = await db.service.rpc('save_teams', sent);
    expect(error).toMatchObject({ code, message: expect.stringContaining(words) });
    expect(tables.teams).toEqual(before);
  });

  it('a name of 120 characters between blanks is taken', async () => {
    const { db } = setup(WORLD);
    const p_teams = [{ id: LYON, name: ` ${'x'.repeat(120)} ` }];
    const { error } = await db.service.rpc('save_teams', { p_tournament_id: T, p_teams });
    expect(error).toBeNull();
  });

  describe('a person deleted between the check of the function and its write', () => {
    const world: World = { ...WORLD, people: { david: { deleted_meanwhile: true } } };

    it('a list that seats them: team_member_gone', async () => {
      const list = [made('Tours', { roster: people(['david']) })];
      expect(await refusalOf(setup(world).rosters.save(T, list, USER))).toMatchObject({
        code: 'team_member_gone',
      });
    });
    it('the Teams tab too', async () => {
      const body = asRead(world, LYON, bodyOf(3, ['anna', 'david']));
      expect(await refusalOf(setup(world).teams.replaceMembers(T, LYON, body, USER))).toMatchObject(
        {
          reason: 'team_member_gone',
        },
      );
    });
    it('a member who keeps the seat writes no note, so the save is taken', async () => {
      const anna = { ...WORLD, people: { anna: { deleted_meanwhile: true } } };
      const list = [changed(anna, LYON, people(['anna', 'david']))];
      expect(await refusalOf(setup(anna).rosters.save(T, list, USER))).toBeNull();
    });
  });
});
