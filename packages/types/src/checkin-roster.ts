/**
 * The check-in desk's "next bout" of one Person, as the API sends it and the desk reads it. One
 * owner: the API's `roster.ts` and web-staff's desk both import this type.
 */
export interface NextMatch {
  scheduledAt: string | null;
  liceName: string | null;
  poolName: string | null;
  tournamentName: string | null;
  /** The Person's team when the bout is a team Match (ruling 1106: Slot holder or Reserve); else null. */
  teamName: string | null;
}
