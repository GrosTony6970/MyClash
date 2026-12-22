/**
 * The double of `replace_team_members` refuses what the real function refuses (0344): a team that is
 * no more, a Person of another Event, and half a roster read. Without these, a test that breaks either rule reads green.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { teamMembersRefusal } from './team-member-refusals';
import {
  asRead,
  bodyOf,
  LYON,
  P,
  rejectionOf,
  setup,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

const WORLD: World = { teams: [{ id: LYON, size: 3, seats: ['anna', 'ben'] }] };

describe('the double of the roster write', () => {
  it('a Person of another Event: 409 team_member_of_event, naming nobody, the roster stays', async () => {
    const { teams } = setup({ ...WORLD, people: { paul: { event_id: 'another-event' } } });
    const sent = asRead(WORLD, LYON, bodyOf(3, ['anna', 'ben', 'paul']));
    const error = await rejectionOf(teams.replaceMembers(T, LYON, sent, USER));
    expect(error).toBeInstanceOf(ConflictException);
    expect((error as ConflictException).getResponse()).toEqual({
      reason: 'team_member_of_event',
      message: 'A Person you named is not a Person of this Event.',
      params: {},
    });
    const [lyon] = await teams.list(T, async () => true);
    expect(lyon!.members.map((member) => member.personId)).toEqual([P.anna, P.ben]);
  });

  const SAVE = { p_team_id: LYON, p_size: 3, p_members: [], p_ratings: [], p_accepts: [] };

  // Lyon has no member, as an `expected` with no list would read.
  it.each([[{ size: 3 }], [{ members: [] }], [{ size: 3, members: null }]])(
    'the roster read %j is no roster',
    async (read) => {
      const { db } = setup({ teams: [{ id: LYON, size: 3, seats: [] }] });
      const sent = { ...SAVE, p_size: 4, p_expected: read };
      const { error } = await db.service.rpc('replace_team_members', sent);
      expect(error?.message).toMatch(/^team_changed:/);
    },
  );

  it('a team deleted during the save: the refusal that answers 404', async () => {
    const { db } = setup({ teams: [] });
    const { error } = await db.service.rpc('replace_team_members', SAVE);
    expect(error).toMatchObject({ code: '23514', details: JSON.stringify({ teamId: LYON }) });
    const save = { db: db.service as never, tournamentId: T, teamId: LYON, personIds: [] };
    expect(await teamMembersRefusal(save, error!)).toBeInstanceOf(NotFoundException);
  });
});
