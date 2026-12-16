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

/**
 * What a phase page chooses among (ruling 67): the Tournaments whose format uses its phase, and the
 * one a link names (`linked`, the address's `?tournamentId`) when its format does not. Without it,
 * the page would open another Tournament and say nothing; with it, the page opens the linked one
 * and says the format has no such phase (`outside`), with no button of the phase.
 */
export function phaseChoices<T extends { id: string; format_json?: unknown }>(
  rows: readonly T[],
  phase: keyof EventPhaseUses,
  linked: string | null,
): { usable: T[]; ids: string[]; outside: (id: string) => boolean } {
  const usable = tournamentsUsing(rows, phase);
  const lacks = (id: string) =>
    rows.some((row) => row.id === id) && !usable.some((r) => r.id === id);
  const extra = linked !== null && lacks(linked) ? [linked] : [];
  return { usable, ids: [...usable.map((row) => row.id), ...extra], outside: lacks };
}
