import type { ExchangeRow, ExchangeType } from './match-row';

// Supabase Realtime postgres_changes payloads use raw DB column names (snake_case).
export interface ExchangeChangeRaw {
  id: string;
  match_id: string;
  sequence: number;
  type: ExchangeType;
  first_striker_color: 'red' | 'blue' | null;
  afterblow_value: number | null;
  first_strike_target: string | null;
  afterblow_target: string | null;
  no_exchange_reason: string | null;
  red_score_delta: number;
  blue_score_delta: number;
  clock_time_ms: number | null;
  round_number: number | null;
  occurred_at: string;
  voided: boolean;
  corrected_exchange_id: string | null;
}

/**
 * Derive the API's exchange aliases from a raw realtime row, so realtime and
 * server-fetched rows share one shape.
 */
export function toExchangeRow(raw: ExchangeChangeRaw): ExchangeRow {
  const scoringSide =
    raw.type === 'clean' || raw.type === 'afterblow' ? raw.first_striker_color : null;
  const scoreDelta =
    scoringSide === 'red'
      ? raw.red_score_delta
      : scoringSide === 'blue'
        ? raw.blue_score_delta
        : null;
  // Defender's NETTED afterblow points (the opposite side's delta) — 0 in
  // deductive mode, the raw afterblow in full. Mirrors the API's listExchanges.
  const defenderDelta =
    raw.type === 'afterblow'
      ? scoringSide === 'red'
        ? raw.blue_score_delta
        : scoringSide === 'blue'
          ? raw.red_score_delta
          : null
      : null;
  return {
    id: raw.id,
    sequence: raw.sequence,
    type: raw.type,
    voided: raw.voided,
    // REQUIRED by the shared timeline: `orderedWithNumbers` sorts on it, so a
    // live-inserted row missing it would sort to the front of the ascending
    // pass and get numbered #1 until the next refresh repaired it.
    occurredAt: raw.occurred_at,
    no_exchange_reason: raw.no_exchange_reason,
    scoringSide,
    scoreDelta,
    defenderDelta,
    clockTimeMs: raw.clock_time_ms,
    // Carried so a live-inserted row can be filtered to the open round like a
    // fetched one; without it a best-of bout's flow would fold every round in.
    round_number: raw.round_number,
    first_strike_target: raw.first_strike_target,
    afterblow_target: raw.afterblow_target,
    corrected_exchange_id: raw.corrected_exchange_id,
  };
}
