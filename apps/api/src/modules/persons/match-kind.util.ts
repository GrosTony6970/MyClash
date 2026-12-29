/**
 * What a referee duty covers: a Pool, a round of a bracket, or a Swiss round. Used by both the
 * personal space cross-event aggregation (me-events.service) and the per-event my-schedule payload
 * (public-schedule.service), so a duty is named the same way in both.
 *
 * Pure `computeMatchKind` + a tiny `fetchBracketRounds` DB helper (bracket round
 * lives on bracket_slots, not on matches, so it needs a follow-up lookup).
 */

import { bracketToken, roundCodeShapeFromConfig } from '@myclash/types';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

export interface MatchKind {
  kind: 'pool' | 'swiss' | 'bracket' | null;
  /**
   * Which round of the bracket, for kind === 'bracket': the token of the bout's code (`SF`, `GF`,
   * `LB2`), which `roundTokenLabel` names. In double elimination three rounds are a "final".
   */
  roundToken: string | null;
  /**
   * Which Swiss round, for kind === 'swiss', else null. Without it every Swiss duty of a tournament
   * is indistinguishable, so the personal space folded five rounds of refereeing into a single card.
   */
  swissRound: number | null;
}

/** The kind of a duty, and which round it is. `config` is the phase's `config_json`. */
export function computeMatchKind(
  phaseType: string | null,
  bracketRound: number | null,
  config: Record<string, unknown> | null,
  swissRound: number | null = null,
): MatchKind {
  if (phaseType === 'pool') return { kind: 'pool', roundToken: null, swissRound: null };
  if (phaseType === 'swiss') return { kind: 'swiss', roundToken: null, swissRound };
  if (phaseType === 'single_elim' || phaseType === 'double_elim') {
    const size = config?.['bracketSize'];
    const roundToken = bracketToken({
      bracketRound,
      bracketSize: typeof size === 'number' ? size : null,
      ...roundCodeShapeFromConfig(config),
    });
    // A bout made by hand holds no place in the bracket: no round to name.
    if (roundToken) return { kind: 'bracket', roundToken, swissRound: null };
  }
  return { kind: null, roundToken: null, swissRound: null };
}

/**
 * Map of match id → Swiss round number (empty matchIds → empty map).
 *
 * Sibling of `fetchBracketRounds` and needed for the same reason: the round
 * number lives on `swiss_rounds`, not on `matches`, so a payload that has only
 * the match needs a follow-up lookup to say WHICH round it is.
 */
export async function fetchSwissRounds(
  client: SupabaseClient,
  matchIds: string[],
): Promise<Map<string, number | null>> {
  const map = new Map<string, number | null>();
  if (matchIds.length === 0) return map;
  const { data, error } = await client
    .from('matches')
    .select('id, swiss_rounds(round_number)')
    .in('id', matchIds);
  if (error) throw databaseFailed('the read of matches', error);
  for (const row of Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []) {
    // Many-to-one embeds are objects, but normalise defensively — a schema
    // change that made the FK non-unique would silently flip this to an array.
    const embed = row['swiss_rounds'];
    const round = Array.isArray(embed) ? embed[0] : embed;
    map.set(
      String(row['id']),
      ((round as { round_number?: number } | null)?.round_number ?? null) as number | null,
    );
  }
  return map;
}

/** Map of bracket_slot id → round number (empty slotIds → empty map). */
export async function fetchBracketRounds(
  client: SupabaseClient,
  slotIds: string[],
): Promise<Map<string, number | null>> {
  const map = new Map<string, number | null>();
  if (slotIds.length === 0) return map;
  const { data, error } = await client.from('bracket_slots').select('id, round').in('id', slotIds);
  if (error) throw databaseFailed('the read of bracket_slots', error);
  for (const s of Array.isArray(data) ? (data as Array<Record<string, unknown>>) : []) {
    map.set(String(s['id']), (s['round'] as number | null) ?? null);
  }
  return map;
}
