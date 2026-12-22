/**
 * What the delete of a team will take, asked before it (`checkRemove`, the plan's Task 6): who is on it and
 * the Pools it leaves. It refuses what `remove` refuses, through the same first half.
 */
import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { TeamsService } from './teams.service';
import { rejectionOf } from './teams.members.composition.fixtures';

const T = '55555555-5555-4555-8555-555555555555';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const slot = (
  id: string,
  position: number | null,
  given: string,
  retired: string | null = null,
) => ({
  id,
  position,
  person_id: `p-${given}`,
  is_captain: false,
  retired_at: retired,
  persons: { given_name: given, family_name: 'Test', global_person_id: null },
});

function setup(over: Record<string, SupabaseRow[]> = {}) {
  const team = {
    id: LYON,
    tournament_id: T,
    name: 'Lyon Blades',
    slug: 'lyon-blades',
    size: 3,
    team_slots: [slot('s1', 1, 'Anna'), slot('s2', null, 'Ben'), slot('s3', 2, 'Gone', 'x')],
  };
  const tables: Record<string, SupabaseRow[]> = {
    teams: [team],
    matches: [],
    bracket_slots: [],
    pool_members: [
      { id: 'pm-1', team_id: LYON, pools: { name: 'Pool B' } },
      { id: 'pm-2', team_id: LYON, pools: { name: 'Pool A' } },
      { id: 'pm-3', team_id: PARIS, pools: { name: 'Pool C' } },
    ],
    ...over,
  };
  const db = mockSupabase(
    Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, { rows }])),
  );
  return { db, teams: new TeamsService(db as never, {} as never) };
}

describe('checkRemove', () => {
  it('names the team, who is on it now, and the Pools it leaves; nothing is written', async () => {
    const { db, teams } = setup();
    expect(await teams.checkRemove(T, LYON)).toEqual({
      name: 'Lyon Blades',
      members: [
        { personId: 'p-Anna', name: 'Anna Test' },
        { personId: 'p-Ben', name: 'Ben Test' },
      ],
      pools: ['Pool A', 'Pool B'],
    });
    expect(selectsFor(db.from, 'pool_members')).toEqual(['pools(name)']);
    expect(filtersFor(db.from, 'pool_members', 'eq')).toEqual([['team_id', LYON]]);
    expect(db.writes).toEqual([]);
  });

  it.each([
    ['a Match', { matches: [{ id: 'm', red_team_id: PARIS, blue_team_id: LYON }] }],
    ['the bracket', { bracket_slots: [{ id: 's', team_a_id: LYON, team_b_id: null }] }],
  ])('refuses as the delete does while %s names the team', async (_, named) => {
    const { teams } = setup(named as never);
    const refused = await rejectionOf(teams.checkRemove(T, LYON));
    expect(refused).toMatchObject({ response: { reason: 'team_in_bouts' } });
    expect(await rejectionOf(teams.remove(T, LYON))).toEqual(refused);
  });

  it("refuses another Tournament's team", async () => {
    const { teams } = setup();
    expect(await rejectionOf(teams.checkRemove(PARIS, LYON))).toMatchObject({ status: 404 });
  });
});
