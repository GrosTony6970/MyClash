/**
 * Normalized substring search for the public Pool Matches list. Matches
 * a query against the round code, both fighter names, both club labels,
 * status, and lice name. Trimmed and folded with the web apps' one search
 * fold, so "remi" matches "Rémi" and "soren" matches "Søren". Empty queries
 * keep every row. Pure; mirrors `filter-participants.ts`.
 */
import { normalizeForSearch as normalize } from '@myclash/ui';

export interface FilterableMatch {
  roundCode: string;
  redFighterName: string | null;
  blueFighterName: string | null;
  redClubAbbrev: string | null;
  blueClubAbbrev: string | null;
  status: string;
  liceName: string | null;
}

export function matchesQuery(m: FilterableMatch, rawQuery: string): boolean {
  const needle = normalize(rawQuery.trim());
  if (needle === '') return true;
  const haystack = normalize(
    [
      m.roundCode,
      m.redFighterName,
      m.blueFighterName,
      m.redClubAbbrev,
      m.blueClubAbbrev,
      m.status,
      m.liceName,
    ]
      .filter((v): v is string => typeof v === 'string')
      .join(' '),
  );
  return haystack.includes(needle);
}
