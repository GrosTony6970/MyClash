import {
  DEFAULT_FORMAT,
  formatOrDamaged,
  storedUses,
  type EventPhaseUses,
  type TournamentFormat,
} from '@myclash/types/tournament-format';

/**
 * The Tournaments of an Event whose format uses `phase` (S3): the Pools, Swiss and Bracket pages
 * offer those alone in their picker. A Tournament with no stored format is Pools, then single
 * elimination (`DEFAULT_FORMAT`). One whose stored format is damaged uses every phase (ruling 69):
 * it stays offered, and its page says the fault.
 */
export function tournamentsUsing<T extends { format_json?: unknown }>(
  rows: readonly T[],
  phase: keyof EventPhaseUses,
): T[] {
  return rows.filter((row) => storedUses(formatOrDamaged(row.format_json))[phase]);
}

/**
 * What a phase page chooses among (ruling 67): the Tournaments whose format uses its phase, and the
 * one a link names (`linked`, the address's `?tournamentId`) when its format does not. Without it,
 * the page would open another Tournament and say nothing; with it, the page opens the linked one
 * and says the format has no such phase (`outside`), with no button of the phase.
 *
 * A Tournament whose stored format is damaged (ruling 69) is `outside` too: the page offers none of
 * its buttons and says the fault, naming it (`damaged`, its name; null for any other).
 */
export function phaseChoices<T extends { id: string; name?: string; format_json?: unknown }>(
  rows: readonly T[],
  phase: keyof EventPhaseUses,
  linked: string | null,
): {
  usable: T[];
  ids: string[];
  outside: (id: string) => boolean;
  damaged: (id: string) => string | null;
} {
  const usable = tournamentsUsing(rows, phase);
  const lacks = (id: string) =>
    rows.some((row) => row.id === id) && !usable.some((r) => r.id === id);
  const damaged = (id: string) => {
    const row = rows.find((r) => r.id === id);
    return row && formatOrDamaged(row.format_json) === 'damaged' ? (row.name ?? '') : null;
  };
  const extra = linked !== null && lacks(linked) ? [linked] : [];
  return {
    usable,
    ids: [...usable.map((row) => row.id), ...extra],
    outside: (id) => lacks(id) || damaged(id) !== null,
    damaged,
  };
}

/**
 * The format a phase page reads for its chosen Tournament. A damaged one reads as the default only
 * to fill what the page shows: the page offers none of its buttons for it (`phaseChoices`).
 */
export function pageFormat(stored: unknown): TournamentFormat {
  const format = formatOrDamaged(stored);
  return format === 'damaged' ? DEFAULT_FORMAT : format;
}
