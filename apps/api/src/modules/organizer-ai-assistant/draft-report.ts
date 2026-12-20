import type { DraftReport } from '@myclash/types';

/**
 * The kinds that write a list of people one by one and skip or miss some of them (ruling 1061.6).
 * Their `apply` answers a `DraftReport`; the result of any other kind stays unread.
 */
const REPORTING_KINDS: ReadonlySet<unknown> = new Set(['add_people', 'register', 'unregister']);

/** What an Apply did, person by person, or undefined for a draft whose kind reports nothing. */
export function draftReportOf(
  results: ReadonlyArray<{ kind: unknown; result: unknown }>,
): DraftReport | undefined {
  return results.find(({ kind }) => REPORTING_KINDS.has(kind))?.result as DraftReport | undefined;
}
