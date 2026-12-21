/**
 * Claude's drafts of the Event's referees by name (slice S8, ruling 1063): a part of
 * `ReadableDraftAction`. Types only, as `readable-draft.ts`. No rating, no address and no id: a referee
 * is their name, with their club when another person has that name.
 */
import type { ReadablePerson } from './readable-draft';

/** A day of the Event (`YYYY-MM-DD`) somebody can referee, whole, or from and to an hour of it. */
export interface ReadableRefereeDay {
  date: string;
  /** Both or neither, on the Event's clock: `09:00`, `24:00`. */
  from?: string;
  to?: string;
}

/** Somebody the draft takes off the referee list, with this many assignments. */
export interface ReadableRefereeOff extends ReadablePerson {
  duties: number;
}

/** Somebody the draft puts on the referee list, or whose roles or days it changes. */
export interface ReadableRefereeChange extends ReadablePerson {
  /** They are not on the list yet. */
  added: boolean;
  /** Added only: the roles they have already, from an earlier time on the list. */
  rolesHeld: string[];
  /** The roles the draft gives them, beside those they have. */
  roles: string[];
  /** Their days, when the draft sets them. An empty list is every day of the Event. */
  days?: {
    before: ReadableRefereeDay[];
    after: ReadableRefereeDay[];
    /** Their assignments still to come that are outside the new days: they stay. */
    dutiesOutside: number;
  };
}

/** Claude's draft of the Event's referee list, as the draft stored it. */
export interface ReadableRosterDraft {
  kind: 'update_referees';
  changes: ReadableRefereeChange[];
  off: ReadableRefereeOff[];
  /** Named, and already as asked: nothing is written for them. */
  unchanged: ReadablePerson[];
}
