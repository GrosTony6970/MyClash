import { failureCode, type ApiFailure } from '@myclash/api-client';
import { PISTE_BUSY_CODE } from '@myclash/types';

type Translate = (key: string, values?: Record<string, string>) => string;

/** What the board calls its bouts and its pistes. */
export interface BoardNames {
  matches: ReadonlyArray<{ id: string; roundCode?: string; tournamentName: string | null }>;
  lices: ReadonlyArray<{ id: string; name: string }>;
}

/**
 * Why a piste refused a bout, in the reader's language and with the board's own names. The API sends
 * ids: an id told an organiser nothing. Null for any other failure, and when the board does not know
 * one of the names: the shared sentence, which names none, is said instead.
 */
export function pisteBusyRefusal(
  failure: ApiFailure,
  t: Translate,
  names: BoardNames,
): string | null {
  if (failureCode(failure) !== PISTE_BUSY_CODE || failure.kind !== 'http') return null;
  const { matchId, conflictingMatchId, liceId, count } = failure.details ?? {};
  const bout = names.matches.find((m) => m.id === matchId);
  const other = names.matches.find((m) => m.id === conflictingMatchId);
  const piste = names.lices.find((l) => l.id === liceId)?.name;
  if (!bout?.roundCode || !other?.roundCode || !piste) return null;
  // A code names the weapon, not the Tournament: two longsword Tournaments both have an LSW-P1-M1.
  const sameTournament = bout.tournamentName === other.tournamentName;
  const nameOf = (m: { roundCode?: string; tournamentName: string | null }) =>
    [m.roundCode, sameTournament ? null : m.tournamentName].filter(Boolean).join(' · ');
  const values = { piste, bout: nameOf(bout), other: nameOf(other) };
  return typeof count === 'number' && count > 1
    ? t('organizer.schedulePage.grid.pisteBusyMore', { ...values, more: String(count - 1) })
    : t('organizer.schedulePage.grid.pisteBusy', values);
}
