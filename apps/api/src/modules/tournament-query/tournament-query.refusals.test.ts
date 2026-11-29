import { describe, expect, it, vi } from 'vitest';
import { ApiExceptionFilter, type ApiErrorResponse } from '../../common/api-exception.filter';
import { TournamentQueryService } from './tournament-query.service';
import type { TournamentQueryToolsService } from './tournament-query.tools.service';
import { makeSupabase, tournamentId, userId } from './tournament-query.service.fixtures';

/**
 * The four refusals of the panel that a reader meets carry a `code` in their problem+json body
 * (ruling 1142), so web-admin can say each in the screen's language. The test sends each refusal
 * through the API's own exception filter and reads the body a browser gets.
 */
async function bodyOf(refusal: Promise<unknown>): Promise<ApiErrorResponse> {
  const thrown = await refusal.then(
    () => null,
    (error: unknown) => error,
  );
  expect(thrown).not.toBeNull();
  let sent: ApiErrorResponse | undefined;
  const reply = {
    status: () => reply,
    header: () => reply,
    send: (body: ApiErrorResponse) => {
      sent = body;
    },
  };
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({ method: 'POST', url: '/q' }),
      getResponse: () => reply,
    }),
  };
  new ApiExceptionFilter().catch(thrown, host as never);
  return sent as ApiErrorResponse;
}

function serviceWith(supabase: ReturnType<typeof makeSupabase>) {
  const organizations = { assertOrgRole: vi.fn(async () => undefined) };
  const aiUsage = { generateWithCap: vi.fn(), getUsageSummary: vi.fn() };
  const tools = {
    getToolContext: vi.fn(async () => ({
      weapons: [],
      poolNames: [],
      liceNumbers: [],
      divisions: [],
    })),
  } as unknown as TournamentQueryToolsService;
  return new TournamentQueryService(
    supabase as never,
    organizations as never,
    aiUsage as never,
    tools,
  );
}

const ask = (service: TournamentQueryService, question: string) =>
  service.query(tournamentId, userId, { question, locale: 'fr' });

describe('the panel refusals name their reason', () => {
  it('a question over 500 characters is query_question_too_long', async () => {
    const body = await bodyOf(ask(serviceWith(makeSupabase()), 'x'.repeat(501)));
    expect(body).toMatchObject({
      status: 400,
      code: 'query_question_too_long',
      detail: 'Question is too long',
    });
  });

  it('an organisation with no AI provider is query_no_ai_provider, still a 404', async () => {
    const supabase = makeSupabase({ answers: { organization_ai_keys: null } });
    const body = await bodyOf(ask(serviceWith(supabase), 'Top fighters'));
    expect(body).toMatchObject({
      status: 404,
      code: 'query_no_ai_provider',
      detail: 'No AI provider configured for this organization',
    });
  });

  it('a reader at the hourly limit is query_rate_limit_reached', async () => {
    const supabase = makeSupabase({
      answers: { tournament_query_settings: { rate_limit_per_hour: 1 } },
    });
    const from = supabase.service.from.getMockImplementation()!;
    supabase.service.from.mockImplementation((table: string) => {
      const chain = from(table);
      if (table === 'tournament_query_history') {
        chain.range = vi.fn(async () => ({ data: [{ id: 'h1' }], error: null })) as never;
      }
      return chain;
    });
    const body = await bodyOf(ask(serviceWith(supabase), 'Top fighters'));
    expect(body).toMatchObject({
      status: 400,
      code: 'query_rate_limit_reached',
      detail: 'Natural-language query rate limit reached',
    });
  });

  it.each([0, 501, 2.5])('a limit of %s is query_rate_limit_range', async (rateLimitPerHour) => {
    const body = await bodyOf(
      serviceWith(makeSupabase()).saveSettings(tournamentId, userId, { rateLimitPerHour } as never),
    );
    expect(body).toMatchObject({
      status: 400,
      code: 'query_rate_limit_range',
      detail: 'Rate limit must be between 1 and 500 queries per hour',
    });
  });
});
