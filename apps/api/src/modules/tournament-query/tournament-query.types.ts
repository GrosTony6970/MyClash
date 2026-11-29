import type { Locale } from '@myclash/i18n';
import type { ToolDefinition } from '../ai-providers/adapters/provider-adapter.interface';
import type { EntrantKind } from '../events/tournament-kind';

/** The screen's language: it words the whole answer, the summary too (ruling 1140). */
export type QueryLanguage = Locale;
export type QueryKind = 'result' | 'clarification' | 'refusal';
export type RenderHint = 'table' | 'list' | 'card' | 'comparison' | 'summary_stats' | 'empty';
export type PhaseFilter = 'pools' | 'elimination' | 'all';
export type FighterStatus = 'active' | 'eliminated' | 'any';
export type MatchStatus = 'pending' | 'in_progress' | 'complete' | 'any';
export type RankMetric = 'wins' | 'win_rate' | 'doubles_rate' | 'afterblow_rate' | 'matches_played';

export interface TournamentToolContext {
  weapons: string[];
  poolNames: string[];
  liceNumbers: number[];
  divisions: string[];
}

export interface TournamentContext extends TournamentToolContext {
  tournamentId: string;
  eventId: string;
  organizationId: string;
  /** The IANA zone of the Event's wall clock: the panel's times print in it (ruling 1142). */
  timeZone: string;
  name: string;
  weapon: string | null;
  /** Who enters: Fighters, or teams (ruling 1110: in a team Tournament the team is the entrant). */
  entrantKind: EntrantKind;
}

export interface ToolCall {
  name: string;
  arguments: Record<string, unknown>;
}

export interface ToolResult {
  render_hint: RenderHint;
  title: string;
  columns?: string[];
  rows?: Array<Record<string, string | number>>;
  items?: Array<{ label: string; value: string | number }>;
  card?: Record<string, string | number>;
  comparison?: { entities: string[]; metrics: Record<string, Array<string | number>> };
  metadata: {
    tool_name: string;
    arguments: Record<string, unknown>;
    row_count?: number;
    notes?: string[];
  };
}

export interface QueryResponse {
  kind: QueryKind;
  language: QueryLanguage;
  toolCalled?: string;
  result?: ToolResult;
  summary?: string;
  message?: string;
  costEur: number;
  totalSpendEur: number;
}

export interface QueryEstimateResponse {
  estimatedCostEur: number;
  currentSpend: number;
  cap: number | null;
  allowed: boolean;
}

/** A tool call's check: it passes, or it is refused with the sentence that says why. */
export type ToolValidationResult = { ok: true } | { ok: false; message: string };

export type TournamentToolDefinition = ToolDefinition;
