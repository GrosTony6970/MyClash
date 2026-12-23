/**
 * The name MyClash writes in place of an erased person's: "Anonym. 1a2b3c4d". It is stored as a name is,
 * so each page, pad, TV, print, email and CSV file prints it as it stands. "Anonym." is short for
 * "anonymous" and for "anonyme": the name reads the same in English and in French, and nothing
 * translates it (ruling 1086).
 */
export const removedProfileName = (code: string): string => `Anonym. ${code}`;

/** The code of such a name; null for any other name. */
export const removedProfileCode = (name: string): string | null =>
  /^Anonym\. ([0-9a-f]{8})$/.exec(name.trim())?.[1] ?? null;
