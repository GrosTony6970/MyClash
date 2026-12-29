/** The profiles ticked for a Workshop as the list gives it. */
export const profilesOf = (
  workshop: { instructors: ReadonlyArray<{ globalPersonId: string | null }> } | null,
): string[] => (workshop?.instructors ?? []).flatMap((i) => i.globalPersonId ?? []);

/**
 * The boxes of the open form after its Workshop was read again (`was`: the list taken before, `now`:
 * this one). One a colleague added is ticked, one they took off is not: with the old boxes, the next
 * save would undo both. A box the organiser changed stays as they put it.
 */
export function takeTicks(
  ticked: readonly string[],
  was: readonly string[],
  now: readonly string[],
): string[] {
  const kept = ticked.filter((id) => now.includes(id) || !was.includes(id));
  const added = now.filter((id) => !was.includes(id) && !kept.includes(id));
  return [...kept, ...added];
}
