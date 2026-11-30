import { describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { TournamentQueryService } from './tournament-query.service';
import type { TournamentQueryToolsService } from './tournament-query.tools.service';
import { makeSupabase, tournamentId, userId } from './tournament-query.service.fixtures';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * A question's history row records a call already answered and paid for (ruling 1155): a failed
 * write is logged in our words and reported, and the organiser still gets the answer.
 */
describe('the query panel’s history write', () => {
  it('answers the question and reports a history it could not write', async () => {
    quietDatabaseLog();
    const db = makeSupabase();
    const tables = db.service.from.getMockImplementation()!;
    db.service.from.mockImplementation((table: string) => {
      const chain = tables(table);
      if (table === 'tournament_query_history') {
        chain.insert = vi.fn(async () => ({
          data: null,
          error: { message: 'connection to db.internal lost' },
        })) as never;
      }
      return chain;
    });
    const aiUsage = {
      generateWithCap: vi.fn(async () => ({
        text: 'Which metric?',
        inputTokens: 10,
        outputTokens: 5,
        costEur: 0.001,
      })),
      getUsageSummary: vi.fn(),
    };
    const tools = {
      getToolContext: vi.fn(async () => ({
        weapons: ['Longsword'],
        poolNames: [],
        liceNumbers: [1],
        divisions: ['open'],
      })),
    } as unknown as TournamentQueryToolsService;
    const service = new TournamentQueryService(
      db as never,
      { assertOrgRole: vi.fn(async () => undefined) } as never,
      aiUsage as never,
      tools,
    );

    const answer = await service.query(tournamentId, userId, { question: 'Top', locale: 'en' });

    expect(answer.kind).toBe('clarification');
    expect(captureApiException).toHaveBeenCalledOnce();
    const [reported] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe('the write of tournament_query_history: no code');
  });
});
