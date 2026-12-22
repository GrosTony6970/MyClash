import type { MedalProposal } from '@myclash/types/medal-proposals';
import { normalizeForSearch } from '@myclash/ui';
import { weaponKey } from '@/lib/weapon-stats';
import type { MedalFormRow } from './profile-form';

/** What makes two medals the same one: the year, the rank, the weapon and the competition. */
const medalKey = (medal: {
  competition: string;
  year: number | string;
  rank: number;
  weapon: string;
}) =>
  [
    Number(medal.year),
    medal.rank,
    weaponKey(medal.weapon),
    normalizeForSearch(medal.competition).trim(),
  ].join('|');

/**
 * The keys of the medals the form already holds. `picked` is the weapon the Fighter chose for a medal
 * that came with none. A row accounts for one medal: with two equal golds and one equal row, the
 * second gold may still be added. A medal whose weapon is known takes its row first, whatever she
 * picks. Between two that came with no weapon, the first of the list takes it.
 */
export function alreadyOnProfile(
  proposals: readonly MedalProposal[],
  rows: readonly MedalFormRow[],
  picked: Readonly<Record<string, string>>,
): Set<string> {
  const rowsLeft = new Map<string, number>();
  for (const row of rows) {
    const key = medalKey(row);
    rowsLeft.set(key, (rowsLeft.get(key) ?? 0) + 1);
  }

  const already = new Set<string>();
  const knownFirst = [
    ...proposals.filter((proposal) => proposal.weapon),
    ...proposals.filter((proposal) => !proposal.weapon),
  ];
  for (const proposal of knownFirst) {
    const weapon = proposal.weapon ?? picked[proposal.key];
    if (!weapon) continue;
    const key = medalKey({ ...proposal, weapon });
    const left = rowsLeft.get(key) ?? 0;
    if (left === 0) continue;
    rowsLeft.set(key, left - 1);
    already.add(proposal.key);
  }
  return already;
}

/** Only a medal nobody has to check is ticked for the Fighter. */
export const startsTicked = (proposal: MedalProposal): boolean =>
  proposal.sure && proposal.weapon !== null && !proposal.mayCountFromMyClash;
