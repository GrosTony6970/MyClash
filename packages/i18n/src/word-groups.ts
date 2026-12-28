/**
 * The word groups the organiser site loads its dictionary by (ruling 1085).
 *
 * A group is the second level of the dictionary: `organizer.swiss.title` is in `organizer.swiss`.
 * The strings directly under a namespace form the group of that namespace: `common.error` is in
 * `common`. The build writes one file per group and locale (`scripts/write-words.mjs`), and
 * `surfaces/admin-routes.ts` says which page needs which. The build, the script that writes that map
 * and the browser all cut with this one function.
 */

/**
 * Cut one level deeper. `packages/types` names `organizer.teams.composition`, so every page of the
 * organiser site needs it; the rest of `organizer.teams` is read on a few pages. The other way round for
 * the AI: many pages say one of its refusals, and what a draft holds is read where drafts are.
 */
const DEEPER_GROUPS: readonly string[] = [
  'organizer.teams.composition',
  'organizer.aiAssistant.readable',
  'organizer.aiAssistant.peopleReport',
];

export function wordGroupOf(key: string): string {
  const deeper = DEEPER_GROUPS.find((group) => key.startsWith(`${group}.`));
  if (deeper) return deeper;
  const [namespace = '', second, ...rest] = key.split('.');
  return rest.length > 0 ? `${namespace}.${second}` : namespace;
}
