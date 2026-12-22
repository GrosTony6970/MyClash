/**
 * A draft's actions by name (MCP slice 4b, call U). The API turns each id a draft action holds
 * into the name people know (`readableDraftActions`); the page and the chat card word these in
 * EN and FR, and Claude reads the same names. No id at any depth: Marie sees "LSW-P2-M04 on
 * Piste 2", never `matchId`. Types only, so no app ships code for them.
 */
import type { DraftSkipReason } from './draft-report';
import type { FormatCardId } from './format-cards';
import type { ReadablePoolRound } from './readable-pool-round';
import type {
  ReadableAutoAssignDraft,
  ReadableLockDraft,
  ReadablePoolCrewDraft,
  ReadableRosterDraft,
  ReadableUnlockDraft,
} from './readable-referees';
import type { ReadableTeamsDraft } from './readable-teams';
import type { FormatEnding, FormatStart, PoolRound } from './tournament-format';

/**
 * A Tournament's format in words (slice S5): its card's name ("Custom" for a mix no card has), its
 * parts and its sizes. `event_info` answers a Tournament's format so, and Claude's drafts their
 * format so; the page words it from the parts, in EN and FR.
 */
export interface FormatInfo {
  name: string;
  start: FormatStart;
  poolRounds: PoolRound;
  ending: FormatEnding;
  /** What "Generate pools" and "Generate bracket" start from; null: the page's own. */
  poolSize: number | null;
  bracketSize: number | null;
}

/**
 * An id the Event does not have: a Match deleted since the draft was made, another Event's
 * Tournament, or an id a failed draft never held. Never the id itself.
 */
export interface ReadableMissing {
  missing: true;
}

/** A row named by its name (a Tournament, a piste, a referee, a referee role), or missing. */
export type ReadableName = { name: string } | ReadableMissing;

/** A Match by its round code (`LSW-P2-M04`) and its Tournament's name. */
export interface ReadableMatch {
  code: string;
  tournament: string;
}

/** A Pool by its number (`P2` is 2) and its Tournament's name. */
export interface ReadablePool {
  number: number;
  tournament: string;
}

/** A phase by its type (`pool`, `swiss`, …) and its Tournament's name. */
export interface ReadablePhase {
  type: string;
  tournament: string;
  /** The phase's pool round (S2 part 2): 1 on every phase but a later pool round (0313). */
  round: number;
}

/** An Event setting a draft of Claude's may change (slice S3): never its status, logo or address. */
export type EventSettingsField =
  'name' | 'startDate' | 'endDate' | 'city' | 'country' | 'timezone' | 'eventKind' | 'photoMode';

/**
 * A stored value the words cannot say: not text, a raw id, or a kind or a photo mode MyClash does
 * not know. Never the value itself, and never read as "no value".
 */
export interface ReadableUnknown {
  unknown: true;
}

/**
 * One setting a draft changes: its value when the draft was made, and the new one, as stored in
 * the draft. A history entry reads the same after a later change of the Event. A day is
 * `YYYY-MM-DD`, a kind and a photo mode their code; null is no value (a city cleared).
 */
export interface ReadableEventChange {
  field: EventSettingsField;
  before: string | null | ReadableUnknown;
  after: string | null | ReadableUnknown;
}

/**
 * One draft action by name, one variant per action kind a draft carries. A plain value the
 * action does not hold (or holds in the wrong type, or as a uuid) is absent. `unsupported` is an action of
 * no known kind: a failed draft from the form flow may store anything the model answered.
 */
export type ReadableDraftAction =
  | {
      kind: 'create_tournament';
      name?: string;
      slug?: string;
      weapon?: string;
      rulesetCode?: string;
      /** The format card it is created on (S3); absent: none, or one no one knows. */
      format?: FormatCardId;
      /**
       * The settings only a draft of Claude's holds (slice S5, review M6): absent on a draft of
       * the chat or the form, and each when the draft does not set it. `wholeFormat` is a whole
       * format Claude drafted (`format` names a card); a cap of null is no cap, and absent.
       */
      rulesetVersion?: string;
      entrantKind?: 'individual' | 'team';
      teamSize?: number;
      blindLineUp?: boolean;
      wholeFormat?: FormatInfo;
      maxEntrants?: number;
      maxWaitlist?: number;
      color?: string;
    }
  | {
      kind: 'generate_pools';
      tournament: ReadableName;
      poolCount?: number;
      targetSize?: number;
      schoolSeparation?: boolean;
      skillBalance?: boolean;
      seed?: number;
      /** How a team Tournament spreads its teams over the Pools. */
      teamSpread?: 'seed' | 'random' | 'rating';
      /** Replace the Tournament's Pools when it has some. */
      force?: boolean;
    }
  | {
      kind: 'generate_bracket';
      tournament: ReadableName;
      phaseType?: 'single_elim' | 'double_elim';
      qualifyCount?: number;
      bracketSize?: number;
      /** The phase whose results seed the bracket, when the action names one. */
      poolPhase?: ReadablePhase | ReadableMissing;
      /** Replace the Tournament's bracket when it has one. */
      force?: boolean;
    }
  | {
      kind: 'schedule_match';
      match: ReadableMatch | ReadableMissing;
      piste: ReadableName;
      /** The start as an ISO instant, or null when the action's time cannot be read. */
      startsAt: string | null;
      /** The Event's zone: the start shows on its wall clock. */
      timezone: string;
    }
  | {
      kind: 'assign_referee';
      referee: ReadableName;
      role: ReadableName;
      /** The Pool the referee is assigned to, when the action names one. */
      pool?: ReadablePool | ReadableMissing;
      /** The Match the referee is assigned to, when the action names one. */
      match?: ReadableMatch | ReadableMissing;
    }
  | {
      /** Claude's draft of the Event's settings (slice S3). */
      kind: 'update_event';
      changes: ReadableEventChange[];
      /** The kind goes from rated to unrated or back: league rankings are recomputed. */
      recomputesLeagues: boolean;
    }
  | {
      /** Claude's draft of the Event's status (slice S3): published, or back to draft. */
      kind: 'set_event_status';
      status: 'published' | 'draft';
      /** Publishing announces the Event to its club's followers (a first publish of a standard Event). */
      announces: boolean;
    }
  | {
      /** Claude's draft of new pistes (slice S4), after the Event's last one, in this order. */
      kind: 'create_lices';
      pistes: ReadablePiste[];
    }
  | {
      /**
       * Claude's draft of one piste's new name (slice S4), as the draft stored it: the name the
       * piste had when it was drafted, and the new one. Absent when not plain text.
       */
      kind: 'rename_lice';
      before?: string;
      after?: string;
    }
  | {
      /**
       * Claude's draft that deletes one piste (slice S4), as the draft stored it: the piste's name
       * (absent when not plain text), its bouts that lose their piste and its scoring logins that
       * lose it, as counted when it was drafted.
       */
      kind: 'delete_lice';
      name?: string;
      bouts: number;
      staffLogins: number;
    }
  | {
      /**
       * Claude's draft that links one of the club's venues to the Event (slice S4), as the draft
       * stored it: the venue's name and the pistes its link copies into the Event, in order (none
       * when it copies none). A name is absent when not plain text.
       */
      kind: 'link_venue';
      venue?: string;
      copies: Array<{ name?: string }>;
    }
  | {
      /**
       * Claude's draft of a Tournament's status (slice S5, ruling 1058): published, or back to
       * draft, as the draft stored it: the Tournament's name (absent when not plain text), and
       * whether its Event was on the public pages then. On a draft Event, a published Tournament
       * shows there once the Event is published.
       */
      kind: 'set_tournament_status';
      tournament?: string;
      status: 'published' | 'draft';
      eventPublic: boolean;
    }
  | {
      /**
       * Claude's draft of a Tournament's settings (slice S5, ruling 1059.4), as the draft stored
       * it: the Tournament's name (absent when not plain text), each setting before → after, and
       * what follows: what a change of kind clears, the match rules back to the new ruleset's,
       * and a format change that may end the Tournament.
       */
      kind: 'update_tournament';
      tournament?: string;
      changes: ReadableTournamentChange[];
      clears: TournamentClear[];
      rulesReset: boolean;
      mayEnd: boolean;
    }
  | {
      /**
       * Claude's draft that deletes a Tournament (slice S5, ruling 1059.6), as the draft stored it:
       * the Tournament's name (absent when not plain text) and what its delete takes with it, as
       * counted when it was drafted: its registrations, its teams and its bouts.
       */
      kind: 'delete_tournament';
      tournament?: string;
      registrations: number;
      teams: number;
      bouts: number;
    }
  | {
      /**
       * Claude's draft of people added to the Event (slice S6, ruling 1061), as the draft stored it:
       * who is added, who is left out and why, the clubs it makes, each with the known one it
       * looks like, and the known clubs the list names by their abbreviation ("ACL" `is` "Amicale du
       * Club Test"). A name is absent when not plain text.
       */
      kind: 'add_people';
      people: ReadablePersonToAdd[];
      skipped: Array<{ name?: string; reason: DraftSkipReason }>;
      newClubs: Array<{ name?: string; like?: string }>;
      knownClubs: Array<{ name?: string; is?: string }>;
    }
  | {
      /**
       * Claude's draft of people registered in a Tournament (slice S6, ruling 1061), as the draft
       * stored it: the Tournament's name, who is entered and with which seed (`seedTaken`: somebody
       * there has it already), who is left out and how they stand there already, the places left before
       * them (null: no cap), and whether its Pools are made and its bracket drawn, for these people are
       * then in none of them. A name is absent when it cannot be shown.
       */
      kind: 'register';
      tournament?: string;
      entrants: Array<ReadablePerson & { seed?: number; seedTaken?: true }>;
      skipped: Array<ReadablePerson & { reason: DraftSkipReason }>;
      placesLeft: number | null;
      poolsMade: boolean;
      bracketMade: boolean;
    }
  | {
      /**
       * Claude's draft of people taken out of a Tournament (slice S6, ruling 1061), as the draft stored
       * it: who goes and how many bouts not yet fought go with each, and how many different bouts that
       * makes (two of them may meet in one). They stay on the Event.
       */
      kind: 'unregister';
      tournament?: string;
      entrants: Array<ReadablePerson & { bouts: number }>;
      bouts: number;
    }
  | ({
      /**
       * Claude's draft of pool round 2 or 3 prepared (slice S7, ruling 1062), as the draft stored it: its
       * Pools and their bouts, with nobody in them. `fighters`: how many go on (its teams in a team
       * Tournament); one alone in the Lower level is counted, and has no seat in `pools`.
       * `preparedPools`: how many Pools the round has already, null when it is not prepared.
       */
      kind: 'prepare_pool_round';
      fighters: number;
      preparedPools: number | null;
    } & ReadablePoolRound)
  | ({
      /**
       * Claude's draft of the draw of pool round 2 or 3 (slice S7, ruling 1062), as the draft stored it:
       * who goes on, best first, into the Upper level or the round (`goOn`), and into the Lower level
       * (`goOnLower`; one alone there has no Pool). They are Fighters, or teams (`teams`), each with their
       * club when another of the round before has that name. Who sits in which Pool is drawn at the yes.
       */
      kind: 'draw_pool_round';
      goOn: ReadablePerson[];
      goOnLower: ReadablePerson[];
      how: 'balanced' | 'by-strength' | 'random';
      keepMetApart: boolean;
      keepClubsApart: boolean;
      /** The round has its Pools already; false: the draw makes them. */
      prepared: boolean;
      /** A draw of a round drawn already: the seats changed by hand since are lost. */
      again: boolean;
      /** The public may open the Tournament: its Fighters get a message. */
      told: boolean;
      /** Some bouts stood before the draw, and may have a time: a name in one may move a referee. */
      mayMoveReferees: boolean;
    } & ReadablePoolRound)
  | ReadableRosterDraft
  | ReadablePoolCrewDraft
  | ReadableAutoAssignDraft
  | ReadableLockDraft
  | ReadableUnlockDraft
  | ReadableTeamsDraft
  | { kind: 'unsupported' };

/**
 * A person of the Event by name; with their club (null: none) when another person of the Event has that
 * name.
 */
export interface ReadablePerson {
  name?: string;
  club?: string | null;
}

/** A person a draft adds. An address is never here: only that they have one (ruling 1053). */
export interface ReadablePersonToAdd {
  name?: string;
  club?: string;
  hemaRatingsId?: string;
  hasEmail: boolean;
  /**
   * Somebody on the Event, or earlier in the list, has this name, in any order, case or accents. It
   * may be the same person, who would then be added twice: only the organiser knows.
   */
  sameName?: true;
}

/** A Tournament setting a draft of Claude's may change (ruling 1059.4), by `event_info`'s names. */
export type TournamentSettingsField =
  | 'name'
  | 'weapon'
  | 'ruleset'
  | 'rulesetVersion'
  | 'format'
  | 'maxEntrants'
  | 'maxWaitlist'
  | 'color'
  | 'kind'
  | 'teamSize';

/**
 * What a change of a Tournament's kind clears, when it holds one: to team, its waiting list and a
 * format a team cannot run; to individual, its team size, line-up, team rules, seat weapons and
 * Armoury.
 */
export type TournamentClear =
  'waitlist' | 'format' | 'teamSize' | 'lineUp' | 'teamRules' | 'seatWeapons' | 'armoury';

/**
 * One Tournament setting a draft changes: its value when the draft was made, and the new one. A
 * kind is its code, a format its words; null is no value (no cap).
 */
export interface ReadableTournamentChange {
  field: TournamentSettingsField;
  before: string | number | FormatInfo | null | ReadableUnknown;
  after: string | number | FormatInfo | null | ReadableUnknown;
}

/**
 * A piste a draft adds, as the draft stored it: its name (absent when it is not plain text) and
 * its colour as `#rrggbb`, or null for none.
 */
export interface ReadablePiste {
  name?: string;
  color: string | null;
}
