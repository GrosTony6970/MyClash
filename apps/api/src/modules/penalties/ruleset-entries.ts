/**
 * The penalties of a card ruleset and the names of its groups: what may be saved, and the one write.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { PenaltyCard } from '@myclash/rulesets';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

export interface PenaltyEntryInput {
  groupNumber: number;
  refNumber: string;
  shortName: string;
  description: string;
  sanctions: readonly PenaltyCard[];
}

/**
 * A rulebook's own code (R7a, B-12), never free text. The column is plain TEXT (migration 0071), so this is
 * the only guard on its shape.
 */
const REF_RE = /^[\w-]{1,20}$/;

/**
 * Refuses a list the database would refuse, and says which penalty. Asked before the FIRST write of a save:
 * found later, the ruleset's other fields were already changed.
 */
export function assertEntriesSavable(entries: readonly PenaltyEntryInput[]): void {
  const seen = new Set<string>();
  for (const { refNumber, groupNumber } of entries) {
    const ref = String(refNumber ?? '').trim();
    if (!REF_RE.test(ref)) {
      throw new BadRequestException(
        `Invalid penalty REF "${refNumber}" — must be 1–20 chars, letters/digits/underscore/hyphen only.`,
      );
    }
    if (seen.has(ref)) {
      throw new BadRequestException(
        `Penalty REF "${ref}" is used twice — each one must be unique.`,
      );
    }
    seen.add(ref);
    if (!Number.isInteger(groupNumber) || groupNumber < 1) {
      throw new BadRequestException(`Penalty "${ref}": its group must be a number from 1.`);
    }
  }
}

/**
 * The ruleset's penalties are `entries` and no other, in one transaction (migration 0371): a refused one
 * leaves the list as it was. Deleted and inserted in two calls, a refused insert left it empty.
 */
export async function replaceRulesetEntries(
  db: SupabaseClient,
  rulesetId: string,
  entries: readonly PenaltyEntryInput[],
): Promise<void> {
  assertEntriesSavable(entries);
  const { data, error } = await db.rpc('replace_penalty_ruleset_entries', {
    p_ruleset_id: rulesetId,
    p_entries: entries.map((entry, index) => ({
      group_number: entry.groupNumber,
      ref_number: entry.refNumber.trim(),
      short_name: entry.shortName,
      description: entry.description,
      sanctions: entry.sanctions,
      sort_order: index + 1,
    })),
  });
  if (error) throw databaseFailed('the call of replace_penalty_ruleset_entries', error);
  if (data !== true) throw new NotFoundException(`Penalty ruleset ${rulesetId} not found`);
}

/** The names as they are stored: trimmed, and none for an empty box. */
export function storedGroupNames(names: Readonly<Record<string, string>>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(names)
      .map(([group, name]) => [group, name.trim()] as const)
      .filter(([, name]) => name !== ''),
  );
}
