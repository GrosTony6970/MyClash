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

/** One place of a Pool by its role, and who takes it, as Claude's draft stored it (slice S8). */
export interface ReadableCrewPlace {
  role?: string | undefined;
  /** Null: the place is cleared. */
  referee: ReadablePerson | null;
  /** Who goes from the place, and from how many bouts of the Pool. */
  leaving: Array<ReadablePerson & { bouts: number }>;
  /** The bouts the referee fights, by code: they are left out, and whoever has the place there keeps it. */
  own: Array<{ bout?: string | undefined; keeps: ReadablePerson[] }>;
  /** The bouts where nobody holds the place once this is applied, by code, or every one of the Pool. */
  nobodyOn: string[] | 'every bout';
  /**
   * Why the referee checker asks for a confirmation (ADR-016): its code and what it is against, and the
   * same in English `words`. The yes goes over these, and no other.
   */
  warnings: Array<{ code: string; label: string; words: string }>;
}

/** Claude's draft of the referees of one Pool, as the draft stored it. */
export interface ReadablePoolCrewDraft {
  kind: 'set_pool_crew';
  tournament?: string | undefined;
  pool?: string | undefined;
  /** In the order they are written. */
  places: ReadableCrewPlace[];
  /** Asked, and so already: nothing is written for them. */
  unchanged: Array<Pick<ReadableCrewPlace, 'role' | 'referee'>>;
}

/** One place of a Pool, a Swiss round or a bracket bout in a plan of auto-assign (slice S8). */
export interface ReadablePlannedPlace {
  /** The name Staffing gives the place; absent: it has none, or none that can be shown. */
  place?: string;
  /** The roles it takes, by name: one of them. */
  roles: string[];
  /**
   * Who comes. `role`: in which role, when the place takes several. `bouts`: on which bouts, by code, when
   * not on all of them.
   */
  takes: Array<ReadablePerson & { role?: string; bouts?: string[] }>;
  /** Who goes. */
  leaves: ReadablePerson[];
  /**
   * Nobody was found for it, or for `some` of its bouts: each reason by its code, and in English `words`.
   * Absent: the place is full.
   */
  empty?: { bouts: 'all' | 'some'; reasons: Array<{ code: string; words: string }> };
}

/** Claude's draft of a plan of auto-assign, as the draft stored it: what changes, and what stays empty. */
export interface ReadableAutoAssignDraft {
  kind: 'auto_assign_referees';
  /** The Event's zone: the starts show on its wall clock. */
  timezone: string;
  /** The Pools, Swiss rounds and bracket bouts where a place changes or stays empty, by their start. */
  units: Array<{
    /** Its Tournament and its name; absent when they cannot be shown. */
    unit?: string | undefined;
    /** The start as an ISO instant, null when it has no time yet. */
    start: string | null;
    /** MyClash cannot check every Fighter of a team there (ruling 1126). */
    uncheckedFighters?: true;
    places: ReadablePlannedPlace[];
  }>;
  /** How many others stay as they are, every place of them full. */
  unitsAsTheyAre: number;
  /** How many assignments made by hand stay. */
  keptByHand: number;
  /** How many have started, or are over, and are left alone. */
  startedUnits: number;
}

/** An assignment that breaks a rule with no exception (ADR-016), and that a lock sends all the same. */
export interface ReadableImpossibleDuty extends ReadablePerson {
  /** The Tournament and the Pool, round or bout; absent when they cannot be shown. */
  unit?: string | undefined;
  role?: string | undefined;
  /** Some of its bouts have started: only the others can still get another referee. */
  started: boolean;
  /** Each reason by its code and what it is against, and in English `words`. */
  reasons: Array<{ code: string; label: string; words: string }>;
}

/** Why a lock tells somebody of none of their assignments. */
export type ReadableNotTold = 'no_account' | 'not_public' | 'nothing_to_come';

/** Claude's draft that locks the referees and tells them (slice S8; ADR-019), as the draft stored it. */
export interface ReadableLockDraft {
  kind: 'lock_referee_plan';
  /** How many assignments are locked, and of how many referees. */
  duties: number;
  referees: number;
  /** Who gets a message: they have an account, and an assignment still to come in a public Tournament. */
  told: ReadablePerson[];
  notTold: Array<ReadablePerson & { why: ReadableNotTold }>;
  /** How many assignments are in a Tournament that is not public: told when it is published. */
  dutiesNotPublic: number;
  /** How many places have nobody, or nobody on some of the bouts to come. */
  emptyPlaces: number;
  /** What the yes sends all the same, and nothing else. */
  impossible: ReadableImpossibleDuty[];
}

/** Claude's draft that unlocks the referees, as the draft stored it. It names nobody, and tells nobody. */
export interface ReadableUnlockDraft {
  kind: 'unlock_referee_plan';
  duties: number;
  referees: number;
}

/** Claude's draft of the Event's referee list, as the draft stored it. */
export interface ReadableRosterDraft {
  kind: 'update_referees';
  changes: ReadableRefereeChange[];
  off: ReadableRefereeOff[];
  /** Named, and already as asked: nothing is written for them. */
  unchanged: ReadablePerson[];
}
