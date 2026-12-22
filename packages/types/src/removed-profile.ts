/**
 * The name MyClash writes in place of an erased person's: "Removed profile 1a2b3c4d". It is stored as a
 * name is, in English, so an export with no language can print it. A screen that words a stored name
 * asks `removedProfileCode` and says it in the reader's language.
 */
export const removedProfileName = (code: string): string => `Removed profile ${code}`;

/** The code of such a name; null for any other name. */
export const removedProfileCode = (name: string): string | null =>
  /^Removed profile ([0-9a-f]{8})$/.exec(name.trim())?.[1] ?? null;
