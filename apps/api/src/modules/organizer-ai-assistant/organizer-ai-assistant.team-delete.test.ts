/**
 * `delete_team` in the draft engine (slice S9, ruling 1080), through the real owner of the teams over seeded
 * rows: what the yes deletes, what refuses it as "not as shown", and what a refused delete leaves behind.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import { EVENT_CHANGED } from './event-actions';
import { resetHarness, service, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { DRAFTS, EVENT } from './organizer-ai-assistant.row-drafts.fixtures';
import { deleteTeamAction } from './team-delete-action';
import { LYON_A, person } from './team-drafts.fixtures';
import { TEAMS_CHANGED_MEANWHILE, TEAMS_OVER } from './team-kinds';
import { applying, teamGround, type World } from './teams-save.fixtures';

beforeEach(resetHarness);

/** The draft of Lyon A's delete, in a world, as the database stores it. */
async function draftIn(world: World = {}) {
  const { owners, ground } = await teamGround(world);
  const built = await deleteTeamAction(owners, ground, LYON_A);
  return JSON.parse(JSON.stringify((built as { action: object }).action)) as object;
}
const applied = async (before: World, now: World = before) =>
  applying(await draftIn(before), now, 'team_delete');

describe('the Apply of a delete of a team', () => {
  it('holds each person with their id, and deletes that one team of that Tournament', async () => {
    const draft = await draftIn({ pools: ['Pool 2'] });
    expect(draft).toMatchObject({
      members: ['marc', 'paul', 'hugo', 'anna'].map((who) => person(who as never)),
      pools: ['Pool 2'],
    });
    const world = await applied({ pools: ['Pool 2'] });
    await expect(world.apply()).resolves.toMatchObject({ status: 'applied' });
    const [gone, ...others] = writesTo(world.db, 'teams');
    expect(others).toEqual([]);
    expect(gone).toMatchObject({ op: 'delete' });
    expect(gone!.filters.map(({ args }) => args)).toEqual(
      expect.arrayContaining([
        ['id', LYON_A],
        ['tournament_id', TOURNAMENT_1],
      ]),
    );
  });

  it.each<[string, World]>([
    ['somebody came onto the team', { lyon: { seats: ['marc', 'paul', 'hugo', 'nils'] } }],
    ['the team was renamed', { lyon: { seats: ['marc'], over: { name: 'Lyon Lions' } } }],
    ['it came into a Pool', { pools: ['Pool 1'] }],
    [
      'a Match names it now',
      { matches: [{ id: 'm', red_team_id: LYON_A, blue_team_id: 'x', status: 'scheduled' }] },
    ],
  ])('%s: "ask again", and nothing is deleted', async (_, now) => {
    const world = await applied({}, now);
    await expect(world.apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(world.db.writes).toEqual([]);
  });

  it('the Tournament is over: it says so', async () => {
    const world = await applied({}, { tournament: { status: 'completed' } });
    await expect(world.apply()).rejects.toMatchObject({ response: TEAMS_OVER });
    expect(world.db.writes).toEqual([]);
  });
});

describe('a delete refused under the write', () => {
  it.each([
    [
      'a Match that came meanwhile',
      new ConflictException({ reason: 'team_in_bouts', message: 'x' }),
    ],
    ['the team is gone', new NotFoundException({ code: 'team_not_found', message: 'x' })],
  ])('%s: this deleted nothing, and the draft names nobody', async (_, error) => {
    const world = await applied({});
    vi.spyOn(world.owners.teams, 'remove').mockRejectedValue(error);
    await expect(world.apply()).rejects.toMatchObject({ response: TEAMS_CHANGED_MEANWHILE });
    const kept = [
      writesTo(world.db, DRAFTS).at(-1)!.row,
      ...writesTo(world.db, 'audit_log').map(({ row }) => row),
    ];
    expect(JSON.stringify(kept)).toContain(TEAMS_CHANGED_MEANWHILE.message);
    expect(JSON.stringify(kept)).not.toMatch(/Marc|Duval|Lyon A/);
  });
});

it('a draft with no list of people is refused, and quotes nothing', async () => {
  applying({}, {}, 'team_delete');
  const { members: _, ...draft } = (await draftIn()) as Record<string, unknown>;
  const saved = await service().createDraftFromAction(EVENT, 'user-1', [draft], { source: 'mcp' });
  expect(saved).toMatchObject({
    status: 'failed',
    validationState: { errors: ['A team delete must hold the members MyClash gave it'] },
  });
});
