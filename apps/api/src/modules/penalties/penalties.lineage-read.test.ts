import { describe, expect, it, vi } from 'vitest';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { captureApiException } from '../../common/observability/sentry';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, supabaseChain } from '../../common/testing/supabase-chain';
import { PenaltiesService } from './penalties.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The lineage lamp of a card ruleset is advisory: when the built-in it is measured against cannot
 * be read, the ruleset is shown with no lamp, and the failed read is reported.
 */
const ROW = { id: 'pr-1', built_in: false, public_visibility: true, name: 'House cards' };

describe('the lineage lamp, the built-in not read', () => {
  it('is left out, and the read is reported', async () => {
    quietFailedCalls();
    const db = mockSupabase({ penalty_rulesets: { rows: [ROW] } });
    const real = db.service.from;
    db.service.from = vi.fn((table: string) => {
      const chain = real(table);
      const { eq } = chain;
      // The baseline is the read that asks for the built-in.
      chain.eq = vi.fn((column: string, value: unknown) =>
        column === 'built_in'
          ? supabaseChain({ data: null, error: { code: '', message: 'fetch failed' } })
          : eq(column, value),
      ) as never;
      return chain;
    }) as never;
    const service = new PenaltiesService(
      db as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await expect(service.describeRulesetLineage('pr-1', 'user-1')).resolves.toBeNull();

    expect(
      vi
        .mocked(captureApiException)
        .mock.calls.map(([fault, at]) => [(fault as Error).message, at]),
    ).toEqual([['the read of penalty_rulesets: no code', { door: 'penalties/lineage' }]]);
  });
});
