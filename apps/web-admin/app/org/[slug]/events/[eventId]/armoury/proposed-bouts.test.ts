import { describe, expect, it } from 'vitest';
import type { TournamentBracketSlotWire } from '@myclash/types/bracket-side';
import { pickerBoutsOf, type PoolRead } from './proposed-bouts';

/**
 * The call picker's bouts (spec "An Armoury call"): three Pools of two bouts each, teams of 3.
 * Each Pool's first scheduled bout with both teams is ticked, unless a live call holds it.
 */
const TEAMS = new Map(
  ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => [id, { name: `Team ${id}`, size: 3 }]),
);

const bout = (id: string, red: string | null, blue: string | null, status = 'scheduled') => ({
  id,
  status,
  red_team_id: red,
  blue_team_id: blue,
  roundCode: `LSW-${id}`,
});

const pool = (poolId: string, ...matches: PoolRead['matches']): PoolRead => ({ poolId, matches });

const POOLS = [
  pool('p1', bout('m1', 'A', 'B'), bout('m2', 'B', 'A')),
  pool('p2', bout('m3', 'C', 'D'), bout('m4', 'D', 'C')),
  pool('p3', bout('m5', 'E', 'F'), bout('m6', 'F', 'E')),
];

const slot = (matchId: string | null, red: string | null, blue: string | null) =>
  ({
    matchId,
    roundCode: `LSW-B-${matchId}`,
    status: 'scheduled',
    redSideId: red,
    blueSideId: blue,
  }) as TournamentBracketSlotWire;

const ticked = (list: ReturnType<typeof pickerBoutsOf>) =>
  list.filter((b) => b.ticked).map((b) => b.matchId);

describe('pickerBoutsOf', () => {
  it('3 Pools: each Pool’s first bout ticked; every bout listed, by its code', () => {
    const list = pickerBoutsOf(POOLS, null, new Set(), TEAMS);
    expect(ticked(list)).toEqual(['m1', 'm3', 'm5']);
    expect(list.map((b) => b.matchId)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5', 'm6']);
    expect(list[0]).toEqual({
      matchId: 'm1',
      code: 'LSW-m1',
      red: 'Team A',
      blue: 'Team B',
      fighters: 6,
      where: 'pool',
      ticked: true,
    });
  });

  it('a Pool whose bout 1 is completed ticks its bout 2; the completed bout is not offered', () => {
    const pools = [pool('p1', bout('m1', 'A', 'B', 'completed'), bout('m2', 'B', 'A'))];
    const list = pickerBoutsOf(pools, null, new Set(), TEAMS);
    expect(list.map((b) => b.matchId)).toEqual(['m2']);
    expect(ticked(list)).toEqual(['m2']);
  });

  it('a Pool whose bout 1 is in a live call ticks bout 2 and lists bout 1 unticked', () => {
    const list = pickerBoutsOf(POOLS.slice(0, 1), null, new Set(['m1']), TEAMS);
    expect(list.map((b) => [b.matchId, b.ticked])).toEqual([
      ['m1', false],
      ['m2', true],
    ]);
  });

  it('a bout with a side not filled, or a team the Tournament does not know: absent', () => {
    const pools = [pool('p1', bout('m1', 'A', null), bout('m2', 'A', 'Z'), bout('m3', 'A', 'B'))];
    expect(pickerBoutsOf(pools, null, new Set(), TEAMS).map((b) => b.matchId)).toEqual(['m3']);
  });

  it('the bracket: an empty seat or no bout yet is absent; two teams present, unticked', () => {
    const bracket = { slots: [slot('b1', 'A', null), slot(null, 'A', 'B'), slot('b2', 'C', 'D')] };
    const list = pickerBoutsOf([], bracket, new Set(), TEAMS);
    expect(list).toEqual([
      {
        matchId: 'b2',
        code: 'LSW-B-b2',
        red: 'Team C',
        blue: 'Team D',
        fighters: 6,
        where: 'bracket',
        ticked: false,
      },
    ]);
  });

  it('a started bracket bout is absent', () => {
    const bracket = { slots: [{ ...slot('b1', 'A', 'B'), status: 'running' }] };
    expect(pickerBoutsOf([], bracket, new Set(), TEAMS)).toEqual([]);
  });

  it('a null bracket read gives the Pools’ bouts only', () => {
    expect(pickerBoutsOf(POOLS, null, new Set(), TEAMS)).toHaveLength(6);
  });

  it('fighters adds both sizes: teams of 3 and 4 give 7', () => {
    const teams = new Map([...TEAMS, ['B', { name: 'Team B', size: 4 }]]);
    expect(pickerBoutsOf(POOLS.slice(0, 1), null, new Set(), teams)[0]?.fighters).toBe(7);
  });
});

/** A team Tournament of two pool rounds (ruling 1434): the reads hold every round's Pools. */
describe('pickerBoutsOf with pool rounds', () => {
  it('round 1 fought, round 2 drawn: the next bout of each round 2 Pool is ticked', () => {
    const roundOne = [
      pool('p1', bout('m1', 'A', 'B', 'completed'), bout('m2', 'C', 'D', 'completed')),
    ];
    const roundTwo = [pool('p5', bout('m9', 'A', 'C'), bout('m10', 'C', 'A'))];
    const list = pickerBoutsOf([...roundOne, ...roundTwo], null, new Set(), TEAMS);
    expect(ticked(list)).toEqual(['m9']);
    expect(list.map((b) => b.matchId)).toEqual(['m9', 'm10']);
  });

  it('round 2 prepared, its bouts with no team yet: none of them offered', () => {
    const roundOne = [pool('p1', bout('m1', 'A', 'B'))];
    const prepared = [pool('p5', bout('m9', null, null), bout('m10', null, null))];
    const list = pickerBoutsOf([...roundOne, ...prepared], null, new Set(), TEAMS);
    expect(list.map((b) => b.matchId)).toEqual(['m1']);
  });
});
