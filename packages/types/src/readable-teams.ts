/**
 * Claude's drafts of the teams of a team Tournament by name (slice S9, ruling 1080): a part of
 * `ReadableDraftAction`. Types only, as `readable-draft.ts`. No rating of a person, no address and no id: a
 * person is their name, with their club when another person of the Event has that name.
 */
import type { ReadablePerson } from './readable-draft';
import type { TeamOutStatus } from './team-out';
import type { TeamRuleFinding } from './team-rules';

/** A value of the team that changes. Null: none. */
export interface ReadableTeamChange<T> {
  before: T | null;
  after: T | null;
}

/**
 * A team rule that the team, as it will be, does not meet: what the yes accepts (`now`), what was accepted
 * already and still holds (`before`), or neither. A rule on the women of the team names nobody.
 */
export interface ReadableTeamRule extends Pick<
  TeamRuleFinding,
  'kind' | 'status' | 'numbers' | 'reason'
> {
  people: ReadablePerson[];
  accepted: 'now' | 'before' | null;
  /** The same in English: "accepted although: Women on the seats: 0; at least 1." */
  words: string;
}

/** One team of the draft: what changes, then the whole team after it. */
export interface ReadableSavedTeam {
  /** The name it has now, or a new team's. Absent when it cannot be shown. */
  team?: string | undefined;
  isNew: boolean;
  /** It is out of the Tournament. */
  out?: TeamOutStatus;
  newName?: string;
  color?: ReadableTeamChange<string>;
  seed?: ReadableTeamChange<number>;
  /** An existing team whose number of seats changes. */
  size?: { before: number; after: number };
  /** `seat` null: a Reserve. */
  joins: Array<ReadablePerson & { seat: number | null }>;
  leaves: Array<ReadablePerson & { seat: number | null }>;
  moves: Array<ReadablePerson & { from: number | null; to: number | null }>;
  /** The Captain changes. After null: nobody is. */
  captain?: ReadableTeamChange<ReadablePerson>;
  /** The team after the draft, every seat, the empty ones too (`person` null). */
  after: {
    seats: Array<{ seat: number; weapon?: string; person: ReadablePerson | null }>;
    reserves: ReadablePerson[];
    captain: ReadablePerson | null;
  };
  rules: ReadableTeamRule[];
  /** MyClash cannot check the whole team against the referees: an empty seat, or no profile. */
  notFullyChecked: boolean;
  /** HEMA Ratings could not be read: those who join have no rating taken. */
  ratingsNotRead: boolean;
  /** The Pools or the bracket are drawn: this new team is in none. */
  inNoPool: boolean;
  /** Somebody joins a team that is drawn, or changes seat: a duty at the time of its Matches goes. */
  mayMoveReferees: boolean;
}

/** Claude's draft of teams made or changed, as the draft stored it. All of them are saved, or none. */
export interface ReadableTeamsDraft {
  kind: 'save_teams';
  tournament?: string | undefined;
  /** The stored team rules cannot be read: no team was judged. */
  rulesUnreadable: boolean;
  teams: ReadableSavedTeam[];
}

/** Claude's draft that deletes one team: who is on it, and what it leaves. */
export interface ReadableTeamDeleteDraft {
  kind: 'delete_team';
  tournament?: string | undefined;
  team?: string | undefined;
  /** It is out of the Tournament. */
  out?: TeamOutStatus;
  /** They stay on the Event, on no team of the Tournament. */
  members: ReadablePerson[];
  /** The Pools it leaves, by name (null: one that cannot be shown). */
  pools: (string | null)[];
}

/**
 * Claude's draft of a Team draw. At random, who will be with whom is dealt after the yes, so nothing here
 * says it; by rating nothing is left to chance, so `byRating` holds the teams.
 */
export interface ReadableTeamDrawDraft {
  kind: 'draw_teams';
  tournament?: string | undefined;
  order: 'random' | 'byRating';
  /** The language of the names it gives the teams. */
  language: 'en' | 'fr';
  /** Seats of a team, how many teams, and how many people stay out of a whole one. */
  size: number;
  teams: number;
  leftOut: number;
  /** Everybody the draw takes, by name; on the referee list, or null: MyClash cannot tell. */
  people: Array<ReadablePerson & { referee: boolean | null }>;
  /** The Tournament has team rules: a drawn team that breaks one is made all the same. */
  rules: boolean;
  /** `teams`: each one's people by seat. `unrated`: how many have no rating, dealt last, by name. */
  byRating?: { unrated: number; teams: ReadablePerson[][]; leftOut: ReadablePerson[] };
}

/** Claude's draft that takes one team out of its Tournament, or brings it back. */
export interface ReadableTeamOutDraft {
  kind: 'set_team_out';
  tournament?: string | undefined;
  team?: string | undefined;
  /** Its status now, and after the yes. Null: it is in. */
  from: TeamOutStatus | null;
  to: TeamOutStatus | null;
  /** Taken out: its Pool Matches forfeited at once, and its Matches of the bracket, which stay. */
  out?: { forfeits: number; bracketLeft: number };
  back?: {
    /** The forfeits taken back; of them, those whose Match stays as it is. */
    broughtBack: number;
    putNothingBack: number;
    /** The Matches forfeited again at once: their other team is out too. */
    forfeitedAgain: number;
    /** The bracket is filled and is not filled again: the team still has its seat, or is not put in it. */
    bracketStays: 'withTeam' | 'withoutTeam' | null;
    /** The teams in once it is back, and the maximum. Null: no maximum. */
    place: { teamsIn: number; cap: number } | null;
  };
  /**
   * What the last forfeit ends: the Pools; one pool round of several; the Pools the bracket waits for, which
   * MyClash then fills; the Tournament.
   */
  ends: 'pools' | 'round' | 'bracket' | 'tournament' | null;
  /** The bracket holds teams already and is filled again: one can take a seat, and another lose one. */
  fillsAgain: boolean;
}

/** Claude's draft that reads the ratings of everybody on a team again. No rating is in it. */
export interface ReadableTeamRatingsDraft {
  kind: 'refresh_team_ratings';
  tournament?: string | undefined;
  /** How many people are on a team. */
  members: number;
}

/** Every draft of Claude's of the teams of a team Tournament. */
export type ReadableTeamDraft =
  | ReadableTeamsDraft
  | ReadableTeamDeleteDraft
  | ReadableTeamDrawDraft
  | ReadableTeamOutDraft
  | ReadableTeamRatingsDraft;

/** A team a draw made, as the report of its Apply says it: who sits where, and the rules it does not meet. */
export interface ReportedTeam {
  team?: string | undefined;
  seats: Array<{ seat: number; person: ReadablePerson | null }>;
  rules: ReadableTeamRule[];
}

/** What a Team draw did. */
export interface ReportedTeamDraw {
  /** The teams it made. Null: they are made, and MyClash could not read them back. */
  made: ReportedTeam[] | null;
  leftOut: ReadablePerson[];
  /** HEMA Ratings could not be read: the drawn people have no rating taken. */
  ratingsNotRead: boolean;
}
