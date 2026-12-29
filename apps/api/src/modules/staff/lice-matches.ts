/**
 * Everything on one lice, for the piste operator's screen.
 *
 * Pure + DI-free so `staff.service.ts` can spend the same select string, the
 * same round-code derivation and the same ordering on every path that reads a
 * lice's matches. Before this, three methods each carried their own verbatim
 * copy of the eight-field round-code block; that is how two surfaces end up
 * calling the same bout by two different names.
 */

import type { TournamentScoringConfig } from '@myclash/types';
import { comparePoolBouts } from '@myclash/types/pool-bout-order';
import type { ListBoard } from '@myclash/types/screen-board';
import { LIST_BOARD_ROUNDS, LIST_BOARD_RULES, listBoardOf } from '../matches/list-board';
import {
  boutSideLabels,
  sideNamesAndColours,
  TEAM_SIDE_EMBEDS,
  type BoutSideEmbeds,
} from '../matches/bout-side-labels';
import { roundCodeFromMatchRow } from '../matches/round-code.helper';
import type { ResolvedReferee } from '../matches/resolve-match-referees';

/**
 * The ONE select for "matches on a lice".
 *
 * `pool_id` is here for referee scope precedence (match → pool → lice); the
 * older mappers ignore it, harmlessly. Every consumer reads a subset, so
 * widening this is safe and narrowing it is not.
 *
 * `!inner` down to the Tournament's `status` lets the public board filter on it
 * (`onlyPublicTournaments`). It drops no bout: `matches.phase_id` and
 * `phases.tournament_id` are both NOT NULL.
 */
export const LICE_MATCH_SELECT = liceMatchSelect();

/**
 * The same row with more columns of its Tournament or of its bracket slot: PostgREST takes each embed
 * once, so a read that needs more (`presented-bout.ts`) cannot add a second one beside it.
 */
export function liceMatchSelect({ tournament = '', slot = '' } = {}): string {
  return (
    'id,status,scheduled_at,started_at,updated_at,match_number_label,pool_id,red_score,blue_score,' +
    'red_registration_id,blue_registration_id,side_order,locked_at,' +
    // Each bout's board (slice 6, call 44): its round wins, current duel and copy.
    `${LIST_BOARD_ROUNDS},${LIST_BOARD_RULES},` +
    `phases!inner(type,config_json,tournaments!inner(id,name,weapon,status,scoring_config_json${tournament})),` +
    `pools(sort_order),bracket_slots(round${slot}),swiss_rounds(round_number),` +
    'red:registrations!matches_red_registration_id_fkey(id,persons(given_name,family_name)),' +
    'blue:registrations!matches_blue_registration_id_fkey(id,persons(given_name,family_name)),' +
    TEAM_SIDE_EMBEDS
  );
}

/**
 * Everything a piste operator can act on or review. `voided` is excluded — it
 * is a deleted bout — which also keeps this list walking the same set as the
 * pad's prev/next arrows (`getMatchNeighbors`).
 */
export const LICE_MATCH_STATUSES = ['scheduled', 'running', 'paused', 'completed'] as const;

/** One row of the piste's day. Its board fields (`ListBoard`): the bout card's duel pill. */
export interface LiceMatchRow extends ListBoard {
  id: string;
  /** `scheduled` | `running` | `paused` | `completed` — never `voided`. */
  status: string;
  /** Carried for referee scope precedence; the UI may later group by pool. */
  poolId: string | null;
  scheduledAt: string | null;
  matchNumberLabel: string | null;
  /** Server-derived, e.g. `SDW-B-SF-M2`. */
  roundCode: string | null;
  /** The Fighter's or the team's name; null while the side is not known. */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** A team side's colour name (call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  redScore: number;
  blueScore: number;
  tournamentId: string | null;
  tournamentName: string | null;
  /** Tournament weapon — feeds `formatRoundCode` on the bracket cards. */
  weapon: string | null;
  /** `pool` | `single_elim` | `double_elim` | `swiss` — which views to offer. */
  phaseType: string | null;
  /** Drives `sideStyle()` for the corner dots. Never hardcode a side colour. */
  scoringConfig: TournamentScoringConfig | null;
  /** Resolved by scope precedence. Empty means "show no referee line". */
  referees: ResolvedReferee[];
}

export interface LiceMatchesPayload {
  liceId: string;
  /**
   * RAW, e.g. `Lice 4`. Callers prefix NOTHING — the organizer's own default
   * naming already produces "Lice N", so a "Lice {name}" template renders
   * "Lice Lice 4".
   */
  liceName: string;
  event: { id: string; slug: string; name: string; status: string } | null;
  /** Full schedule order, unlimited, completed bouts included. */
  matches: LiceMatchRow[];
}

/**
 * Schedule order: `scheduled_at` ascending with unscheduled bouts last, then
 * the match number, then the label, then the id.
 *
 * The tie-break is done here rather than in PostgREST because PostgREST sorts
 * `match_number_label` as a string, which puts M10 ahead of M2 as soon as a
 * pool reaches double digits — the trap `comparePoolBouts` covers on every
 * list of a Pool's bouts.
 */
export function compareLiceMatchOrder(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
): number {
  const at = (a['scheduled_at'] as string | null) ?? null;
  const bt = (b['scheduled_at'] as string | null) ?? null;
  if (at !== bt) {
    if (at === null) return 1;
    if (bt === null) return -1;
    return at < bt ? -1 : 1;
  }
  const al = (a['match_number_label'] as string | null) ?? '';
  const bl = (b['match_number_label'] as string | null) ?? '';
  // A TOTAL order: a tie left here falls to the order SQL gave the rows, and
  // the three reads that walk a piste each ask SQL in their own way. A bracket
  // bout's label is its bare slot ("2", "10"), which has no bout number: it is
  // compared as text, its digits as numbers; then the id settles the rest.
  const byLabel = comparePoolBouts(al, bl);
  if (byLabel !== 0) return byLabel;
  const [aid, bid] = [String(a['id'] ?? ''), String(b['id'] ?? '')];
  return aid === bid ? 0 : aid < bid ? -1 : 1;
}

export function mapLiceMatchRow(
  row: Record<string, unknown>,
  referees: ResolvedReferee[],
): LiceMatchRow {
  const phase = row['phases'] as {
    type?: string;
    tournaments?: {
      id?: string;
      name?: string;
      weapon?: string | null;
      scoring_config_json?: unknown;
    };
  } | null;
  return {
    id: row['id'] as string,
    status: row['status'] as string,
    poolId: (row['pool_id'] as string | null) ?? null,
    scheduledAt: (row['scheduled_at'] as string | null) ?? null,
    matchNumberLabel: (row['match_number_label'] as string | null) ?? null,
    roundCode: roundCodeFromMatchRow(row),
    ...sideNamesAndColours(boutSideLabels(row as BoutSideEmbeds<never>)),
    redScore: (row['red_score'] as number | null) ?? 0,
    blueScore: (row['blue_score'] as number | null) ?? 0,
    ...listBoardOf(row),
    // Already joined by LICE_MATCH_SELECT — the screen needs the id to reach
    // the tournament's pools and bracket, and the phase type to know which of
    // those two even exist.
    tournamentId: phase?.tournaments?.id ?? null,
    tournamentName: phase?.tournaments?.name ?? null,
    // Joined all along by LICE_MATCH_SELECT and thrown away here. The bracket
    // view derives its per-card round code from it, and with `weapon` null
    // `formatRoundCode` returns undefined — which is why the piste's bracket
    // cards were the only ones in the product with no code on them.
    weapon: phase?.tournaments?.weapon ?? null,
    phaseType: phase?.type ?? null,
    scoringConfig: (phase?.tournaments?.scoring_config_json as TournamentScoringConfig) ?? null,
    referees,
  };
}
