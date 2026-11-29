import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TournamentQueryService } from './tournament-query.service';
import type { TournamentQueryToolsService } from './tournament-query.tools.service';
import {
  eventId,
  makeSupabase,
  orgId,
  tournamentId,
  userId,
} from './tournament-query.service.fixtures';

describe('TournamentQueryService', () => {
  let supabase: ReturnType<typeof makeSupabase>;
  let organizations: { assertOrgRole: ReturnType<typeof vi.fn> };
  let aiUsage: {
    generateWithCap: ReturnType<typeof vi.fn>;
    getUsageSummary: ReturnType<typeof vi.fn>;
  };
  let tools: TournamentQueryToolsService;

  beforeEach(() => {
    supabase = makeSupabase();
    organizations = { assertOrgRole: vi.fn(async () => undefined) };
    aiUsage = {
      generateWithCap: vi.fn(async () => ({
        text: '',
        toolCall: { name: 'rank_fighters', arguments: { metric: 'win_rate', limit: 5 } },
        inputTokens: 100,
        outputTokens: 50,
        costEur: 0.003,
      })),
      getUsageSummary: vi.fn(async () => ({
        totalSpendEur: 0.42,
        cap: 5,
        remainingEur: 4.58,
        callCount: 2,
      })),
    };
    tools = {
      getToolContext: vi.fn(async () => ({
        weapons: ['Longsword'],
        poolNames: [],
        liceNumbers: [1],
        divisions: ['open'],
      })),
      execute: vi.fn(async () => ({
        render_hint: 'table',
        title: 'Top fighters',
        columns: ['Rank', 'Fighter'],
        rows: [{ Rank: 1, Fighter: 'Ada' }],
        metadata: {
          tool_name: 'rank_fighters',
          arguments: { metric: 'win_rate', limit: 5 },
          row_count: 1,
        },
      })),
    } as unknown as TournamentQueryToolsService;
  });

  it('estimates cost without calling the LLM', async () => {
    const service = new TournamentQueryService(
      supabase as never,
      organizations as never,
      aiUsage as never,
      tools,
    );

    const result = await service.estimate(tournamentId, userId, {
      question: 'Top 5 fighters by win rate',
    });

    expect(result.allowed).toBe(true);
    expect(result.estimatedCostEur).toBeGreaterThan(0);
    expect(aiUsage.generateWithCap).not.toHaveBeenCalled();
    expect(organizations.assertOrgRole).toHaveBeenCalledWith(orgId, userId, 'admin');
  });

  it('saveSettings refuses the removed coaches setting with a 400 and writes nothing', async () => {
    const service = new TournamentQueryService(
      supabase as never,
      organizations as never,
      aiUsage as never,
      tools,
    );

    await expect(
      service.saveSettings(tournamentId, userId, {
        accessPolicy: 'organizers_head_judges_coaches',
      } as never),
    ).rejects.toThrow(new BadRequestException('Invalid query access policy'));
    expect(supabase.service.from).not.toHaveBeenCalledWith('tournament_query_settings');
  });

  describe('head judge policy', () => {
    function refereeSupabase() {
      const base = makeSupabase();
      const settingsChains: Array<{
        select: ReturnType<typeof vi.fn>;
        eq: ReturnType<typeof vi.fn>;
      }> = [];
      base.service.from.mockImplementation((table: string) => {
        const chain = makeSupabase().service.from(table) as unknown as {
          maybeSingle: unknown;
          select: ReturnType<typeof vi.fn>;
          eq: ReturnType<typeof vi.fn>;
        };
        if (table === 'tournament_query_settings') settingsChains.push(chain);
        if (table === 'tournament_query_settings') {
          chain.maybeSingle = vi.fn(async () => ({
            data: { access_policy: 'organizers_head_judges', rate_limit_per_hour: 60 },
            error: null,
          }));
        }
        if (table === 'global_persons') {
          chain.maybeSingle = vi.fn(async () => ({ data: { id: 'g1' }, error: null }));
        }
        if (table === 'event_referees') {
          chain.maybeSingle = vi.fn(async () => ({ data: { person_id: 'g1' }, error: null }));
        }
        return chain as never;
      });
      return Object.assign(base, { settingsChains });
    }

    function expectSettingsReadOf(chains: ReturnType<typeof refereeSupabase>['settingsChains']) {
      expect(chains).toHaveLength(1);
      expect(chains[0]!.select).toHaveBeenCalledWith('access_policy, rate_limit_per_hour');
      expect(chains[0]!.eq).toHaveBeenCalledWith('tournament_id', tournamentId);
    }

    it('estimate lets an Event referee in when the Tournament allows head judges', async () => {
      organizations.assertOrgRole.mockRejectedValue(new ForbiddenException('no'));
      const db = refereeSupabase();
      const service = new TournamentQueryService(
        db as never,
        organizations as never,
        aiUsage as never,
        tools,
      );
      const result = await service.estimate(tournamentId, userId, { question: 'Top fighters' });
      expect(result.allowed).toBe(true);
      expectSettingsReadOf(db.settingsChains);
    });

    it('history lets an Event referee in when the Tournament allows head judges', async () => {
      organizations.assertOrgRole.mockRejectedValue(new ForbiddenException('no'));
      const db = refereeSupabase();
      const service = new TournamentQueryService(
        db as never,
        organizations as never,
        aiUsage as never,
        tools,
      );
      await expect(service.history(tournamentId, userId)).resolves.toEqual({ queries: [] });
      expectSettingsReadOf(db.settingsChains);
    });
  });

  it('uses org BYOK/event cap, validates one tool call, persists user history, and returns same-language results', async () => {
    const service = new TournamentQueryService(
      supabase as never,
      organizations as never,
      aiUsage as never,
      tools,
    );

    const result = await service.query(tournamentId, userId, {
      question: 'Quels sont les 5 meilleurs tireurs au taux de victoire ?',
    });

    expect(result.kind).toBe('result');
    expect(result.language).toBe('fr');
    expect(result.toolCalled).toBe('rank_fighters');
    expect(aiUsage.generateWithCap).toHaveBeenCalledWith(
      orgId,
      eventId,
      'natural_language_query',
      expect.objectContaining({ toolChoice: 'required' }),
    );
    expect(supabase.queries.some((query) => query.table === 'tournament_query_history')).toBe(true);
  });

  it('returns a clarification when the LLM tool call is invalid', async () => {
    aiUsage.generateWithCap.mockResolvedValueOnce({
      text: '',
      toolCall: { name: 'rank_fighters', arguments: { metric: 'win_rate', weapon: 'Rapier' } },
      inputTokens: 50,
      outputTokens: 20,
      costEur: 0.001,
    });
    const service = new TournamentQueryService(
      supabase as never,
      organizations as never,
      aiUsage as never,
      tools,
    );

    const result = await service.query(tournamentId, userId, { question: 'Top Rapier fighters' });

    expect(result.kind).toBe('clarification');
  });

  it('rejects unauthorized users, missing BYOK, and empty questions before LLM calls', async () => {
    const service = new TournamentQueryService(
      supabase as never,
      organizations as never,
      aiUsage as never,
      tools,
    );
    organizations.assertOrgRole.mockRejectedValueOnce(new ForbiddenException('no'));
    await expect(service.query(tournamentId, userId, { question: 'Top fighters' })).rejects.toThrow(
      ForbiddenException,
    );

    supabase = makeSupabase();
    supabase.service.from.mockImplementation((table: string) => {
      const chain = makeSupabase().service.from(table);
      if (table === 'organization_ai_keys') {
        chain.maybeSingle = vi.fn(async () => ({ data: null, error: null }));
      }
      return chain;
    });
    const missingKeyService = new TournamentQueryService(
      supabase as never,
      organizations as never,
      aiUsage as never,
      tools,
    );
    await expect(
      missingKeyService.query(tournamentId, userId, { question: 'Top fighters' }),
    ).rejects.toThrow(NotFoundException);

    await expect(service.query(tournamentId, userId, { question: ' ' })).rejects.toThrow(
      BadRequestException,
    );
    expect(aiUsage.generateWithCap).not.toHaveBeenCalledWith(
      orgId,
      eventId,
      'natural_language_query',
      expect.objectContaining({ user: ' ' }),
    );
  });
});
