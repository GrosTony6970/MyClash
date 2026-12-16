import {
  formatUses,
  tournamentFormatOf,
  type EventPhaseUses,
} from '@myclash/types/tournament-format';

/**
 * The Tournaments of an Event whose format uses `phase` (S3): the Pools, Swiss and Bracket pages
 * offer those alone in their picker. A Tournament with no stored format is Pools, then single
 * elimination (`DEFAULT_FORMAT`).
 */
export function tournamentsUsing<T extends { format_json?: unknown }>(
  rows: readonly T[],
  phase: keyof EventPhaseUses,
): T[] {
  return rows.filter((row) => formatUses(tournamentFormatOf(row.format_json))[phase]);
}
