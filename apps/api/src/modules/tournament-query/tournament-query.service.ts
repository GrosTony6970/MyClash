import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { isReportedFault, problemOf } from '../../common/api-exception.filter';
import { logReason } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import { countRows } from '../../common/pg-aggregate';
import { AIUsageService } from '../ai-usage/ai-usage.service';
import { OrganizationsService } from '../organizations/organizations.service';
import { SupabaseService } from '../supabase/supabase.service';
import {
  QUERY_ACCESS_POLICIES,
  type TournamentQueryDto,
  type TournamentQuerySettingsDto,
} from './dto/tournament-query.dto';
import {
  DEFAULT_RATE_LIMIT,
  assertQueryAccess,
  mapQuerySettings,
  queryTournamentContext,
  readableQueryContext,
  readQuerySettings,
  type QuerySettingsRow,
} from './tournament-query.access';
import {
  noAiProvider,
  questionTooLong,
  rateLimitRange,
  rateLimitReached,
} from './tournament-query.refusals';
import {
  buildTournamentToolDefinitions,
  normalizeQuestionAliases,
  validateToolCall,
} from './tournament-query.tools';
import { TournamentQueryToolsService } from './tournament-query.tools.service';
import { queryWords } from './tournament-query.words';
import type {
  QueryEstimateResponse,
  QueryLanguage,
  QueryResponse,
  ToolCall,
  ToolResult,
  TournamentContext,
  TournamentToolContext,
} from './tournament-query.types';
import type { GenerationRequest } from '../ai-providers/adapters/provider-adapter.interface';
import { databaseFailed, reportDatabaseFault } from '../../common/database-failed';

const FEATURE = 'natural_language_query';

/** Where a failure behind an answered question is reported from. */
const QUERY_DOOR = 'tournaments/query';

@Injectable()
export class TournamentQueryService {
  private readonly logger = new Logger(TournamentQueryService.name);

  constructor(
    private readonly supabase: SupabaseService,
    private readonly organizations: OrganizationsService,
    private readonly aiUsage: AIUsageService,
    private readonly tools: TournamentQueryToolsService,
  ) {}

  async estimate(
    tournamentId: string,
    actorUserId: string,
    dto: TournamentQueryDto,
  ): Promise<QueryEstimateResponse> {
    const question = this.assertQuestion(dto.question);
    const tournament = await readableQueryContext(this.accessDeps(), tournamentId, actorUserId);
    await assertQueryAccess(
      this.accessDeps(),
      tournament,
      actorUserId,
      await readQuerySettings(this.supabase, tournamentId),
    );
    // The hint prices the question's first call, the one the Ask reserves, and compares it with
    // the Event cap only: a summary call may follow, and the key's, the organisation's and the
    // platform's budgets are checked when the question is asked.
    const { request } = await this.questionRequest(tournament, dto.locale, question);
    const [estimate, usage] = await Promise.all([
      this.aiUsage.estimateCall(tournament.organizationId, request),
      this.aiUsage.getUsageSummary(tournament.eventId),
    ]);
    // No active key: no price to show, and the Ask answers the named `noAiProvider` refusal.
    const estimatedCostEur = estimate ?? 0;
    return {
      estimatedCostEur,
      currentSpend: usage.totalSpendEur,
      cap: usage.cap,
      allowed:
        estimate === null || usage.cap === null || usage.totalSpendEur + estimate <= usage.cap,
    };
  }

  async query(
    tournamentId: string,
    actorUserId: string,
    dto: TournamentQueryDto,
  ): Promise<QueryResponse> {
    const question = this.assertQuestion(dto.question);
    // The screen's language words the whole answer, whatever the question's (ruling 1140).
    const language = dto.locale;
    const t = queryWords(language);
    const tournament = await readableQueryContext(this.accessDeps(), tournamentId, actorUserId);
    const settings = await readQuerySettings(this.supabase, tournamentId);
    await assertQueryAccess(this.accessDeps(), tournament, actorUserId, settings);
    await this.assertOrganizerAIKey(tournament.organizationId);
    await this.assertRateLimit(tournamentId, actorUserId, settings.rateLimitPerHour);

    const { request, toolContext } = await this.questionRequest(tournament, language, question);
    const generation = await this.aiUsage.generateWithCap(
      tournament.organizationId,
      tournament.eventId,
      FEATURE,
      request,
    );

    /** The question's own row, which the hourly limit counts. */
    const record = (toolName: string | null, summary: string | null, costEur: number) =>
      this.persistHistory(tournament, actorUserId, question, language, toolName, summary, costEur);

    const toolCall = generation.toolCall as ToolCall | undefined;
    if (!toolCall) {
      const response = this.messageResponse(
        'clarification',
        language,
        t('queryAnswers.clarification'),
        generation.costEur,
      );
      await record(null, null, generation.costEur);
      return response;
    }

    const validation = validateToolCall(toolCall, toolContext, t);
    if (!validation.ok) {
      const response = this.messageResponse(
        'clarification',
        language,
        validation.message,
        generation.costEur,
      );
      await record(toolCall.name, response.message ?? null, generation.costEur);
      return response;
    }

    let result: ToolResult;
    try {
      result = await this.tools.execute(tournament, toolCall.name, toolCall.arguments, t);
    } catch (failure) {
      // The question is paid for: without its row the hourly limit does not count it, and each
      // retry pays again.
      await record(toolCall.name, null, generation.costEur);
      throw failure;
    }
    const summary = await this.maybeSummarize(tournament, question, language, result);
    await record(toolCall.name, summary.text ?? result.title, generation.costEur + summary.cost);
    const usage = await this.aiUsage.getUsageSummary(tournament.eventId);
    return {
      kind: 'result',
      language,
      toolCalled: toolCall.name,
      result,
      summary: summary.text || undefined,
      costEur: generation.costEur + summary.cost,
      totalSpendEur: usage.totalSpendEur,
    };
  }

  async history(tournamentId: string, actorUserId: string) {
    const tournament = await readableQueryContext(this.accessDeps(), tournamentId, actorUserId);
    await assertQueryAccess(
      this.accessDeps(),
      tournament,
      actorUserId,
      await readQuerySettings(this.supabase, tournamentId),
    );
    const { data, error } = await this.supabase.service
      .from('tournament_query_history')
      .select('question, language, tool_name, summary, cost_eur, created_at')
      .eq('tournament_id', tournamentId)
      .eq('user_id', actorUserId)
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw databaseFailed('the read of tournament_query_history', error);
    return { queries: data ?? [] };
  }

  async getSettingsForTournament(tournamentId: string, actorUserId: string) {
    const tournament = await queryTournamentContext(this.supabase, tournamentId);
    await this.organizations.assertOrgRole(tournament.organizationId, actorUserId, 'admin');
    return readQuerySettings(this.supabase, tournamentId);
  }

  async saveSettings(tournamentId: string, actorUserId: string, dto: TournamentQuerySettingsDto) {
    const tournament = await queryTournamentContext(this.supabase, tournamentId);
    await this.organizations.assertOrgRole(tournament.organizationId, actorUserId, 'admin');
    const rateLimit = dto.rateLimitPerHour ?? DEFAULT_RATE_LIMIT;
    if (!Number.isInteger(rateLimit) || rateLimit < 1 || rateLimit > 500) {
      throw rateLimitRange();
    }
    const accessPolicy = dto.accessPolicy ?? 'organizers_only';
    if (!(QUERY_ACCESS_POLICIES as readonly string[]).includes(accessPolicy)) {
      throw new BadRequestException('Invalid query access policy');
    }
    const { data, error } = await this.supabase.service
      .from('tournament_query_settings')
      .upsert({
        tournament_id: tournamentId,
        access_policy: accessPolicy,
        rate_limit_per_hour: rateLimit,
        updated_by_user_id: actorUserId,
        updated_at: new Date().toISOString(),
      })
      .select('*')
      .single();
    if (error) throw databaseFailed('the write of tournament_query_settings', error);
    return mapQuerySettings(data as QuerySettingsRow);
  }

  private accessDeps() {
    return { supabase: this.supabase, organizations: this.organizations };
  }

  /** The question's call, built once for the Ask and for its cost hint, so the hint prices it. */
  private async questionRequest(
    tournament: TournamentContext,
    language: QueryLanguage,
    question: string,
  ): Promise<{ request: GenerationRequest; toolContext: TournamentToolContext }> {
    const toolContext = await this.tools.getToolContext(tournament);
    const request: GenerationRequest = {
      system: this.systemPrompt(language),
      user: JSON.stringify({
        tournament: {
          id: tournament.tournamentId,
          name: tournament.name,
          weapon: tournament.weapon,
          // 'team': the team is the entrant, so `fighter` takes a team's name (ruling 1110).
          entrant_kind: tournament.entrantKind,
        },
        language,
        question: normalizeQuestionAliases(question),
      }),
      model: 'default',
      maxTokens: 900,
      temperature: 0.1,
      tools: buildTournamentToolDefinitions(toolContext),
      toolChoice: 'required',
    };
    return { request, toolContext };
  }

  private async assertOrganizerAIKey(orgId: string) {
    const { data, error } = await this.supabase.service
      .from('organization_ai_keys')
      .select('id')
      .eq('organization_id', orgId)
      .eq('is_active', true)
      .maybeSingle();
    if (error) throw databaseFailed('the read of organization_ai_keys', error);
    if (!data) throw noAiProvider();
  }

  private async assertRateLimit(tournamentId: string, userId: string, limit: number) {
    const since = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    // Counted in JS: `id.count()` is a server-side aggregate, which PostgREST
    // rejects with aggregates disabled (the default, and what this stack runs).
    // Unlike the AI budget call sites this one DID surface the error — so with
    // aggregates off, every natural-language query 400'd here before reaching
    // the model. See `common/pg-aggregate.ts`.
    const count = await countRows((from, to) =>
      this.supabase.service
        .from('tournament_query_history')
        .select('id')
        .eq('tournament_id', tournamentId)
        .eq('user_id', userId)
        .gte('created_at', since)
        .range(from, to),
    );
    if (count >= limit) {
      throw rateLimitReached();
    }
  }

  /**
   * One sentence over a long result, from a second paid call. It is an extra: the first call is paid
   * and its answer is ready, so a summary that is refused (a spending limit, a switch) or fails leaves
   * the answer without one. A fault is logged in our words and reported, as the chat does.
   */
  private async maybeSummarize(
    tournament: TournamentContext,
    question: string,
    language: QueryLanguage,
    result: ToolResult,
  ): Promise<{ text: string | null; cost: number }> {
    const rowCount = result.metadata.row_count ?? result.rows?.length ?? result.items?.length ?? 0;
    if (!['table', 'comparison', 'summary_stats'].includes(result.render_hint) || rowCount <= 3) {
      return { text: null, cost: 0 };
    }
    const request: GenerationRequest = {
      system:
        language === 'fr'
          ? 'Resume ce resultat en UNE phrase francaise, maximum 30 mots. Utilise seulement les faits fournis.'
          : 'Summarise this result in ONE sentence, max 30 words. Use only facts from the data.',
      user: JSON.stringify({ question, result }),
      model: 'default',
      maxTokens: 80,
      temperature: 0.2,
    };
    const { organizationId, eventId } = tournament;
    try {
      const generated = await this.aiUsage.generateWithCap(
        organizationId,
        eventId,
        FEATURE,
        request,
      );
      return { text: generated.text.trim() || null, cost: generated.costEur };
    } catch (failure) {
      if (isReportedFault(problemOf(failure))) {
        this.logger.error(`The summary of a query answer failed: ${logReason(failure)}`);
        captureApiException(failure, { door: QUERY_DOOR });
      }
      return { text: null, cost: 0 };
    }
  }

  private async persistHistory(
    tournament: TournamentContext,
    userId: string,
    question: string,
    language: QueryLanguage,
    toolName: string | null,
    summary: string | null,
    costEur: number,
  ) {
    // The history of a question already answered and paid for: a failed write is logged and
    // reported, not thrown, so the organiser still gets the answer (ruling 1155).
    const { error } = await this.supabase.service.from('tournament_query_history').insert({
      tournament_id: tournament.tournamentId,
      event_id: tournament.eventId,
      user_id: userId,
      question,
      language,
      tool_name: toolName,
      summary,
      cost_eur: costEur,
    });
    if (error) {
      reportDatabaseFault('the write of tournament_query_history', error, QUERY_DOOR);
    }
  }

  private messageResponse(
    kind: 'clarification' | 'refusal',
    language: QueryLanguage,
    message: string,
    costEur: number,
  ): QueryResponse {
    return { kind, language, message, costEur, totalSpendEur: costEur };
  }

  private systemPrompt(language: QueryLanguage) {
    return [
      'You are a query assistant for MyClash, a HEMA tournament management platform.',
      'Convert the user question about THIS tournament into exactly one tool call.',
      'Never write SQL. Never invent data. Never predict outcomes. Never widen tournament scope.',
      'If the question is vague, ask one short clarification instead of guessing.',
      'If out of scope, refuse briefly.',
      `Answer clarifications/refusals in ${language === 'fr' ? 'French' : 'English'}.`,
    ].join('\n');
  }

  private assertQuestion(question: string) {
    const trimmed = question?.trim();
    if (!trimmed) throw new BadRequestException('Question is required');
    if (trimmed.length > 500) throw questionTooLong();
    return trimmed;
  }
}
