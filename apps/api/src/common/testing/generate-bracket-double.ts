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
  }>;
}

export interface GenerateBracketDouble {
  answers: { generate_bracket: RpcAnswer };
  /** Every call, its arguments whole. */
  calls: GenerateBracketArgs[];
}

/** What `done` says of the bracket it replaced, for a test that reads the audit line. */
export const REPLACED = { matches: 7, played: 2 };

/** `refusal`: what the call answers in place of `done`. */
export function generateBracketDouble(refusal?: ChainResult): GenerateBracketDouble {
  const calls: GenerateBracketArgs[] = [];
  const answer: RpcAnswer = (sent) => {
    calls.push(sent as unknown as GenerateBracketArgs);
    const done = { answer: 'done', phaseId: 'phase-new', replaced: REPLACED };
    return refusal ?? { data: done, error: null };
  };
  return { answers: { generate_bracket: answer }, calls };
}
