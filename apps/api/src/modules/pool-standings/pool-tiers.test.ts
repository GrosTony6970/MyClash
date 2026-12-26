/**
 * The level of each seat of the rounds with levels (`pool-tiers.ts`; S2 part 3, Task 5). The code
 * acts on this read (who ranks above whom), so it is paged: PostgREST can cut at 1000 rows, silently.
 * The double ignores the projection, so the select string is asserted.
 */
import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { tiersOfRounds } from './pool-tiers';

const seat = (n: number, phase: string, tier: string) => ({
  id: `m-${String(n).padStart(5, '0')}`,
  registration_id: `reg-${n}`,
  pools: { tier, phase_id: phase },
  'pools.tier': tier,
  'pools.phase_id': phase,
});

describe('tiersOfRounds', () => {
  it("reads each seat's level by round, page after page by id", async () => {
    // 1200 seats of round 2: the double answers 1000 at most, as PostgREST does.
    const rows = Array.from({ length: 1200 }, (_, i) => seat(i, 'r2', i % 2 ? 'lower' : 'upper'));
    const db = mockSupabase({ pool_members: { rows, maxRows: 1000 } });

    const tiers = await tiersOfRounds(db as never, ['r2']);

    expect(tiers.get('r2')?.size).toBe(1200);
    expect(tiers.get('r2')?.get('reg-0')).toBe('upper');
    expect(tiers.get('r2')?.get('reg-1199')).toBe('lower');
    expect(new Set(selectsFor(db.from, 'pool_members'))).toEqual(
      new Set(['id, registration_id, team_id, pools!inner(tier, phase_id)']),
    );
    expect(filtersFor(db.from, 'pool_members', 'in')[0]).toEqual(['pools.phase_id', ['r2']]);
    expect(filtersFor(db.from, 'pool_members', 'not')[0]).toEqual(['pools.tier', 'is', null]);
  });

  it("a team Tournament: each team's level, by its team id (slice 6 part 2)", async () => {
    const rows = [
      { ...seat(1, 'r2', 'upper'), registration_id: null, team_id: 'team-lyon' },
      { ...seat(2, 'r2', 'lower'), registration_id: null, team_id: 'team-nice' },
    ];
    const db = mockSupabase({ pool_members: { rows } });

    const tiers = await tiersOfRounds(db as never, ['r2']);

    expect([...(tiers.get('r2') ?? [])]).toEqual([
      ['team-lyon', 'upper'],
      ['team-nice', 'lower'],
    ]);
    expect(new Set(selectsFor(db.from, 'pool_members'))).toEqual(
      new Set(['id, registration_id, team_id, pools!inner(tier, phase_id)']),
    );
  });

  it('reads nothing for no round', async () => {
    const db = mockSupabase({ pool_members: { rows: [] } });
    expect((await tiersOfRounds(db as never, [])).size).toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });
});
