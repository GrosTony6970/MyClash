/**
 * Split a piste's matches into runs of one tournament, for DISPLAY. The matches keep the order
 * they came in: the piste fights Longsword bronze, Sabre bronze, then the Longsword final, so
 * Longsword heads two runs. One group per tournament put the Longsword final second, and the
 * scorekeeper called it too early.
 *
 * Deliberately not `groupLiceMatchesByTournament` (lice-tournament-context.ts):
 * that one drops matches with no `tournamentId`, because its output drives
 * pool/bracket FETCHES and there is nothing to fetch without an id. A display
 * list must drop nothing — a bout the operator has to score is not allowed to
 * vanish because its phase lost its tournament join. Those stay in their place,
 * in a null-id run the caller labels generically.
 *
 * React-free and structurally typed, like its sibling.
 */

export interface DisplayMatchGroup<T> {
  /** Null for a run of matches with no tournament. */
  tournamentId: string | null;
  tournamentName: string | null;
  matches: T[];
}

interface GroupableMatch {
  tournamentId?: string | null;
  tournamentName?: string | null;
}

export function groupMatchesForDisplay<T extends GroupableMatch>(
  matches: readonly T[],
): Array<DisplayMatchGroup<T>> {
  const groups: Array<DisplayMatchGroup<T>> = [];
  for (const match of matches) {
    const tournamentId = match.tournamentId || null;
    const last = groups.at(-1);
    if (last && last.tournamentId === tournamentId) {
      last.matches.push(match);
      continue;
    }
    groups.push({ tournamentId, tournamentName: match.tournamentName ?? null, matches: [match] });
  }
  return groups;
}

/**
 * Whether the grouping is worth rendering as headed subsections.
 *
 * One group means every heading would say the same thing, which on a phone-
 * sized piste screen costs a row of vertical space and buys nothing.
 */
export function needsTournamentHeadings(
  groups: ReadonlyArray<DisplayMatchGroup<unknown>>,
): boolean {
  return groups.length > 1;
}
