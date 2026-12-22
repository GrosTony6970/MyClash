import type { ReportedTeamDraw } from './readable-teams';

/**
 * What the Apply of one of Claude's people drafts did, person by person (slice S6, ruling 1061.6; the
 * referee list, slice S8).
 * A list of 300 never stops half-way: whoever cannot be written is named here and the rest go on.
 * Claude tells it in the chat, and the draft page shows it after Apply. Names only: never an
 * address, an id, or a database's words. Types only, so no app ships code for them.
 */
export interface DraftReport {
  /** Who was written, in the order of the draft. */
  done: ReportedPerson[];
  skipped: DraftSkip[];
  /** Who could not be written (for a removal, taken out by this draft): a new draft may try again. */
  notSaved: ReportedPerson[];
  /** Who found no place left in the Tournament when their turn came. */
  noPlace?: ReportedPerson[];
  /** Of `done`: saved, with no link to their MyClash profile. */
  withoutProfile?: string[];
  /** Of `done`: nothing tells them from another person of their name at another Event. */
  unmatchable?: ReportedPerson[];
  /** The clubs the Apply made, for an organiser to review. */
  newClubs?: string[];
  /**
   * A draft of a Pool's referees (slice S8), whose lists above are empty: the places as they stand. When
   * one could not be set, neither were those after it.
   */
  crew?: { set: ReportedPlace[]; notSet: ReportedPlace[] };
  /**
   * A lock of the referees (slice S8), whose lists above are empty too: they are locked, and the message of
   * this many assignments could not be sent.
   */
  lock?: { notTold: number };
  /** A Team draw (slice S9), whose lists above are empty too: the teams it made. */
  teams?: ReportedTeamDraw;
  /**
   * The ratings of the teams read again (slice S9), whose lists above are empty too: how many were written,
   * and the teams accepted as they are whose numbers changed, by name (null: one that cannot be shown).
   */
  ratings?: { written: number; acceptedMoved: (string | null)[] };
}

/** One place of a Pool by its role, and who was to take it; null: nobody. A name is absent when it cannot be shown. */
export interface ReportedPlace {
  role?: string | undefined;
  referee: { name?: string | undefined; club?: string | null | undefined } | null;
}

/**
 * Somebody of a report, by name; with their club (null: none) when the draft showed it, because
 * another person of the Event has that name.
 */
export type ReportedPerson = string | { name: string; club: string | null };

/**
 * Why a person of the list is not written: on the Event already, or given twice in the list. For a
 * list of people to register, how they stand in the Tournament already: the status of their entry. For
 * the referee list: they are on it already, with those roles and days.
 */
export type DraftSkipReason =
  | 'already_on_roster'
  | 'repeated_in_list'
  | 'registered'
  | 'checked_in'
  | 'waitlist'
  | 'withdrawn'
  | 'disqualified'
  | 'already_as_asked';

/** A person a draft or its Apply leaves out, and why. */
export interface DraftSkip {
  name: string;
  /** When another person of the Event has that name: their club, null for none. */
  club?: string | null;
  reason: DraftSkipReason;
}
