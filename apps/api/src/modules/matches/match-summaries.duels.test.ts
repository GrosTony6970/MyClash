import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { matchSummaries } from './match-summaries';
import { summarySeed } from './match-summaries.fixtures';

/**
 * A bout fought as a series of duels carries its duel count as its `bestOf` (slice 6, D12): the
 * pad's summary and the TV name "Duel 2 of 4" from it. Its own file: `match-summaries.test.ts` is
 * at its line budget.
 */
describe('matchSummaries on a bout of duels', () => {
  it("answers the Pool's duel count, 4, as the bout's bestOf", async () => {
    const seed = summarySeed();
    const matches = seed.matches as { rows: Record<string, unknown>[] };
    const duels = {
      ruleset_config: {
        matchFormat: {
          teamDuels: {
            pool: { count: 4, fightAll: true },
            bracket: { count: 3, fightAll: false },
            finals: { count: 3, fightAll: false },
          },
        },
      },
    };
    const supabase = mockSupabase({
      ...seed,
      matches: {
        rows: matches.rows.map((row) =>
          row['id'] === 'pool' ? { ...row, match_rules: duels } : row,
        ),
      },
    });

    const summaries = await matchSummaries(supabase.service as never, ['pool'], null);

    expect(summaries.get('pool')?.bestOf).toBe(4);
  });
});
