import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentQueryService } from './tournament-query.service';
import type { TournamentQueryToolsService } from './tournament-query.tools.service';
import { makeSupabase, orgId, tournamentId, userId } from './tournament-query.service.fixtures';

/**
 * The Ask button's cost hint (ruling 1165): it prices the question's first call on the
 * organisation's model, as the pending usage row will reserve it, and compares it with the Event
 * cap. The organisation's, the key's and the platform's budgets are checked when it is asked.
 */
describe('the query panel’s cost hint', () => {
  const aiUsage = {
    generateWithCap: vi.fn(),
    getUsageSummary: vi.fn(),
    estimateCall: vi.fn(),
  };
  const tools = {
    getToolContext: vi.fn(async () => ({
      weapons: ['Longsword'],
      poolNames: [],
      liceNumbers: [1],
      divisions: ['open'],
    })),
  } as unknown as TournamentQueryToolsService;
  let service: TournamentQueryService;

  beforeEach(() => {
    vi.clearAllMocks();
    aiUsage.generateWithCap.mockResolvedValue({
      text: 'Which metric?',
      inputTokens: 10,
      outputTokens: 5,
      costEur: 0.001,
    });
    aiUsage.getUsageSummary.mockResolvedValue({ totalSpendEur: 0.42, cap: 5 });
    aiUsage.estimateCall.mockResolvedValue(0.05);
    service = new TournamentQueryService(
      makeSupabase() as never,
      { assertOrgRole: vi.fn(async () => undefined) } as never,
      aiUsage as never,
      tools,
    );
  });

  // One request builder for both: the hint prices the very call the Ask sends.
  it('prices the same request the Ask sends, on the organisation’s key', async () => {
    const dto = { question: 'Top 5 fighters by win rate', locale: 'fr' as const };

    await service.estimate(tournamentId, userId, dto);
    await service.query(tournamentId, userId, dto);

    const [estimatedOrg, estimated] = aiUsage.estimateCall.mock.calls[0]!;
    expect(estimatedOrg).toBe(orgId);
    expect(estimated).toEqual(aiUsage.generateWithCap.mock.calls[0]![3]);
  });

  it.each([
    ['refuses a question that would go over the Event cap (4.98 + 0.05)', 4.98, false],
    ['allows a question that lands exactly on it (4.95 + 0.05)', 4.95, true],
  ])('%s', async (_case, spent, allowed) => {
    aiUsage.getUsageSummary.mockResolvedValue({ totalSpendEur: spent, cap: 5 });
    const result = await service.estimate(tournamentId, userId, { question: 'Top', locale: 'en' });
    expect(result).toMatchObject({ estimatedCostEur: 0.05, allowed });
  });

  // No key: no price, and the Ask stays live so it answers the named `noAiProvider` refusal.
  it('answers allowed with no price when the organisation has no AI key', async () => {
    // Even over the cap: the key is what is missing, and the Ask is the one to say so.
    aiUsage.getUsageSummary.mockResolvedValue({ totalSpendEur: 5.2, cap: 5 });
    aiUsage.estimateCall.mockResolvedValue(null);
    const result = await service.estimate(tournamentId, userId, { question: 'Top', locale: 'en' });
    expect(result).toMatchObject({ estimatedCostEur: 0, allowed: true });
  });
});
