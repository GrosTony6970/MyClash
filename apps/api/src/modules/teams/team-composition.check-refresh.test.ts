/**
 * How many people "Refresh ratings" will read again, asked before it (`checkRefresh`, the plan's Task 6).
 * It refuses what the refresh refuses, through the same first half (`team-composition.refresh.test.ts`
 * holds each refusal), and writes nothing.
 */
import { describe, expect, it } from 'vitest';
import {
  LYON,
  NANTES,
  rejectionOf,
  setup,
  snapshotOf,
  T,
  type World,
} from './teams.members.composition.fixtures';

const WORLD: World = {
  tournament: { team_rules: [{ kind: 'team_rating_total', max: 4500, unratedAs: 1000 }] },
  teams: [
    { id: LYON, size: 3, seats: ['anna', 'ben'], reserves: ['zoe'] },
    { id: NANTES, size: 3, seats: ['hugo'] },
  ],
  snapshot: snapshotOf({ anna: 1520 }),
};

describe('checkRefresh', () => {
  it('counts every named member, a Reserve too, as the refresh then writes them', async () => {
    const { db, composition } = setup(WORLD);
    const { members } = await composition.checkRefresh(T);
    expect(members).toBe(4);
    expect(db.rpc).not.toHaveBeenCalled();
    expect((await composition.refreshRatings(T)).members).toBe(members);
  });

  it.each([
    [
      'once drawn',
      { pooled: [{ id: 'pm-1', team_id: LYON, 'pools.phases.tournament_id': T }] },
      'ratings_frozen_by_draw',
    ],
    ['with no rating rule', { tournament: { team_rules: [] } }, 'team_rule_no_rating'],
    ['with no snapshot yet', { snapshot: { rows: [] } }, 'hema_ratings_not_synced'],
  ])('%s: refused, as the refresh', async (_, over, reason) => {
    const { composition } = setup({ ...WORLD, ...over });
    const refused = await rejectionOf(composition.checkRefresh(T));
    expect(refused).toMatchObject({ response: { reason } });
    expect(await rejectionOf(composition.refreshRatings(T))).toEqual(refused);
  });
});
