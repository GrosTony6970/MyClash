/**
 * `refresh_team_ratings` in the draft engine (slice S9, ruling 1080.12), through the real owner of the
 * ratings over seeded rows: what the yes writes and reports, and what refuses it as "not as shown".
 */
import { ConflictException } from '@nestjs/common';
import type { DraftReport } from '@myclash/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { databaseFailed } from '../../common/database-failed';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { writesTo } from '../../common/testing/supabase-chain';
import { EVENT_CHANGED } from './event-actions';
import { resetHarness, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { DRAFTS } from './organizer-ai-assistant.row-drafts.fixtures';
import { TEAMS_CHANGED_MEANWHILE, TEAMS_OVER } from './team-kinds';
import { refreshRatingsAction } from './team-ratings-action';
import { applying, teamGround, type World } from './teams-save.fixtures';

beforeEach(resetHarness);

const RULED: World = {
  tournament: { team_rules: [{ kind: 'member_rating', max: 1600, unratedAs: 1000 }] },
  rated: { marc: 1550, lea: 1500 },
};
async function applied(now: World = RULED) {
  const { owners, ground } = await teamGround(RULED);
  const { action } = (await refreshRatingsAction(owners, ground)) as { action: object };
  const world = applying(JSON.parse(JSON.stringify(action)) as object, now, 'team_ratings_refresh');
  return { ...world, action };
}
const refreshes = (world: Awaited<ReturnType<typeof applied>>) =>
  world.db.rpc.mock.calls.filter(([name]) => name === 'refresh_team_member_ratings');

describe('the Apply of the ratings read again', () => {
  it('writes them once, and reports how many, with no rating in the draft or the report', async () => {
    const world = await applied();
    const { report } = (await world.apply()) as unknown as { report: DraftReport };
    const calls = refreshes(world);
    expect(calls).toHaveLength(1);
    expect(calls[0]![1]).toMatchObject({ p_tournament_id: TOURNAMENT_1 });
    expect(report).toEqual({
      ...{ done: [], skipped: [], notSaved: [] },
      ratings: { written: 6, acceptedMoved: [] },
    });
    expect(JSON.stringify([world.action, report])).not.toMatch(/1550|1500|Marc|Léa/);
  });

  it('names the accepted teams whose numbers changed, and no name that holds an address', async () => {
    const world = await applied();
    vi.spyOn(world.owners.teamComposition, 'refreshRatings').mockResolvedValue({
      members: 6,
      acceptedMoved: ['Lyon A', 'marie@example.org'],
    });
    const { report } = (await world.apply()) as unknown as { report: DraftReport };
    expect(report.ratings).toEqual({ written: 6, acceptedMoved: ['Lyon A', null] });
  });

  it.each<[string, World]>([
    ['somebody came onto a team', { ...RULED, paris: { seats: ['lea', 'tom', 'nils'] } }],
    ['the Pools were drawn', { ...RULED, drawn: true }],
    ['the rule on ratings went', { ...RULED, tournament: { team_rules: [] } }],
  ])('%s: "ask again", and nothing is written', async (_, now) => {
    const world = await applied(now);
    await expect(world.apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(refreshes(world)).toEqual([]);
    expect(world.db.writes).toEqual([]);
  });

  it('the Tournament is over: it says so', async () => {
    const over = { ...RULED.tournament, status: 'completed' };
    const world = await applied({ ...RULED, tournament: over });
    await expect(world.apply()).rejects.toMatchObject({ response: TEAMS_OVER });
  });

  it('drawn under the write: nothing was saved; a database that failed may have saved it', async () => {
    quietFailedCalls();
    const refused = await applied();
    const refresh = (world: typeof refused, error: unknown) =>
      vi.spyOn(world.owners.teamComposition, 'refreshRatings').mockRejectedValue(error);
    refresh(refused, new ConflictException({ reason: 'ratings_frozen_by_draw', message: 'x' }));
    await expect(refused.apply()).rejects.toMatchObject({ response: TEAMS_CHANGED_MEANWHILE });
    // The judgement after the write failed: the ratings are there, so never "none of it was saved".
    const lost = await applied();
    refresh(lost, databaseFailed('the read of team_member_ratings', { code: '57014' }));
    await lost.apply().catch(() => undefined);
    const { error } = writesTo(lost.db, DRAFTS).at(-1)!.row as { error: string };
    expect(error).not.toContain('none of it was saved');
  });
});
