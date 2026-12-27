/**
 * `generate_bracket` (migration 0351) for a test over `mockSupabase`: what it was sent, and its answer.
 * That the function does write the bracket, whole or not at all, is proved on a real database
 * (`scripts/lib/generate-bracket-probe.mjs`).
 *
 * Spread `answers` into the double's functions, beside the rules stamp:
 * `mockSupabase(tables, { ...stamp, ...generated.answers })`. Test-only, like `supabase-chain.ts`.
 */
import type { ChainResult, RpcAnswer } from './supabase-chain';

/** What the API sends. A double of the call, so the shape is written again here on purpose. */
export interface GenerateBracketArgs {
  p_tournament: string;
  p_replaces: string | null;
  p_discard: number;
  p_type: 'single_elim' | 'double_elim';
  p_match_rules: string;
  p_config: Record<string, unknown>;
  p_slots: Array<{
    round: number;
    position: number;
    sourceAType: string;
    sourceARef: string;
    sourceBType: string;
    sourceBRef: string;
    bout: boolean;
    bronze: boolean;
    label: string;
  }>;
  p_phase: string;
  p_actor: string | null;
}

export interface GenerateBracketDouble {
  answers: { generate_bracket: RpcAnswer };
  /** Every call, its arguments whole. */
  calls: GenerateBracketArgs[];
}

const DONE: ChainResult = { data: { answer: 'done' }, error: null };

/** `refusals`: what the first calls answer in place of `done`, in order. */
export function generateBracketDouble(...refusals: ChainResult[]): GenerateBracketDouble {
  const calls: GenerateBracketArgs[] = [];
  const answer: RpcAnswer = (sent) => {
    calls.push(sent as unknown as GenerateBracketArgs);
    return refusals[calls.length - 1] ?? DONE;
  };
  return { answers: { generate_bracket: answer }, calls };
}
