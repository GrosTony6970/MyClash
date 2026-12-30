/**
 * "Who scored" for a team bout, as the public reads it (`GET matches/:id/team-scorers`; slice 4
 * plan, call 15, ruling 1299), and a team's public page and list. Types only, on a subpath: it
 * ships to no page through the package root.
 *
 * Nothing here names a Person or a member's row of the team: a row is keyed on the wire by its
 * number or by its place in the list, never by an id (call 18). A team's own id travels only as
 * `PublicTeam.sideId`: in the teams list, to join the standings' side key, and on the team page
 * (`PublicTeamOnPage.sideId`), for its live refresh. A bout's travels as `PublicTeamBout.matchId`.
 * Neither is shown.
 */
import type { TeamOutStatus } from './team-out';

/** What one row scored and took in one round of the bout. */
export interface ScorerRound {
  round: number;
  /** What the row's own team gained on the Exchanges while it was on the piste. */
  scored: number;
  /** What the other team gained on those Exchanges. */
  taken: number;
}

/**
 * One person who was on the piste for the team (rulings 1180, 1282: a Reserve on a number and the
 * member who held it first are two rows; one person on two numbers is one), one number with no
 * named member ("Fighter 3"), or the hits with no Fighter recorded (rulings 1183, 1188: `name`
 * and `position` both null).
 */
export interface TeamScorerRow {
  /** The member's name; null for a number with no name, a removed member, and no Fighter recorded. */
  name: string | null;
  /** The first number the person took in the bout; null for no Fighter recorded. */
  position: number | null;
  /** The member was force-deleted: the row stays, the name goes (ruling 1181). */
  removed: boolean;
  /** The address of the person's public fighter page; null when that page does not answer. */
  fighterSlug: string | null;
  /** One entry per round of the bout, in order. */
  byRound: ScorerRound[];
  /** The totals over every round. */
  scored: number;
  taken: number;
}

/**
 * The best scorer among the named persons, over the totals: one or two names, or the count when
 * three or more share the best total. Absent (null) when the best total is 0.
 */
export type TopScorer = { scored: number; names: string[] } | { scored: number; tied: number };

/** One team's table. */
export interface TeamScorers {
  rows: TeamScorerRow[];
  /** What the cards added to the team's board, per round (ruling 1249): in no person's row. */
  fromCards: Array<{ round: number; points: number }>;
  /** What the head referee added or took by hand, per round (ruling 2054): in no row either. */
  fromCorrections: Array<{ round: number; points: number }>;
  top: TopScorer | null;
}

/**
 * One round's board, as shown; `zeroed` when the doubles limit wiped it. On a round that counts up
 * and ended by its sheet, the round's column plus its cards is this board. Two exceptions: a bout
 * ended by forfeit or black card after hits holds the forfeit's score (ruling 1302: the bout page
 * says so when the two differ), and a closed round whose correction was refused keeps its old
 * snapshot.
 */
export interface BoutRoundBoard {
  round: number;
  red: number;
  blue: number;
  zeroed: boolean;
}

/**
 * Who fought one duel for a team (slice 6 plan, call 23): never an id (call 18). The pair's name
 * and number; a side that names nobody, its seat N (ruling 723); no number past its seats, and in
 * the extra duel (call 17).
 */
export interface DuelSide {
  name: string | null;
  position: number | null;
  /** The member was force-deleted: the number stays, the name goes (ruling 1181). */
  removed: boolean;
}

/** One closed duel of a series of duels: who fought it, its board, how it ended. */
export interface BoutDuel {
  duel: number;
  /** Null: that side is no team the reader knows. */
  red: DuelSide | null;
  blue: DuelSide | null;
  redScore: number;
  blueScore: number;
  winner: 'red' | 'blue' | null;
  /** "Duel lost" (ruling 1243): which side lost it so, `both` when nobody came for either. */
  lost: 'red' | 'blue' | 'both' | null;
  /** The duel after a level series in a bracket (ruling 1241). */
  extra: boolean;
}

/** The answer of `GET matches/:id/team-scorers`. A team with no names has no table (ruling 723). */
export interface BoutScorers {
  rounds: BoutRoundBoard[];
  roundsWon: { red: number; blue: number };
  red: TeamScorers | null;
  blue: TeamScorers | null;
  /** Each closed duel of a series of duels, in order; null on a bout that is not one. */
  duels: BoutDuel[] | null;
}

/** A live member of a team (slice 4 plan, call 8). No Person id, no `checked` (call 18). */
export interface PublicTeamMember {
  name: string;
  /** The Slot number; null for a Reserve. */
  position: number | null;
  captain: boolean;
}

/**
 * A team as the public reads it (`GET events/:eventSlug/tournaments/:tournamentSlug/teams`). No
 * seed (call 18).
 */
export interface PublicTeam {
  /**
   * The team's id, only to join the `sideId` the standings and the podium carry: never shown
   * (call 18).
   */
  sideId: string;
  name: string;
  slug: string;
  colour: string | null;
  logoUrl: string | null;
  size: number;
  captainName: string | null;
  /** The live members: the Slot holders by number, then the Reserves. */
  members: PublicTeamMember[];
  /**
   * Null while the team is in; else the organiser's word for it out (ruling 1341). An out team
   * stays on the public lists, marked (ruling 1343).
   */
  outStatus: TeamOutStatus | null;
}

/** One bout of the team, from the team's side. */
export interface PublicTeamBout {
  /** Only to build the bout page's address: never shown. */
  matchId: string;
  /** The bout's code (`LSW-P1-M1`), never its stored label. */
  roundCode: string;
  /** Null while the other side is not known (a bracket bout). */
  opponentName: string | null;
  opponentColour: string | null;
  status: string;
  /** The team's result from the stored winner, never from the scores; null until completed. */
  outcome: 'win' | 'loss' | 'draw' | null;
  /** The board; on a best-of bout, its last round's; a duel bout's: the sum of its duels. */
  ownScore: number;
  opponentScore: number;
  /** The rounds each side won, on a bout of more than one round; null on a bout of one round. */
  ownRoundsWon: number | null;
  opponentRoundsWon: number | null;
}

/** A member on the team's page: with the address of her public fighter page, when it answers. */
export interface PublicTeamPageMember extends PublicTeamMember {
  fighterSlug: string | null;
}

/** The team on its own page: its members link to their fighter pages (the list's do not). */
export interface PublicTeamOnPage extends Omit<PublicTeam, 'members'> {
  members: PublicTeamPageMember[];
}

/** One person's totals over the team's bouts (a row of `TeamScorerRow`, without the rounds). */
export interface PublicTeamScorerRow {
  name: string | null;
  position: number | null;
  removed: boolean;
  fighterSlug: string | null;
  scored: number;
  taken: number;
}

/** "Who scored" over the team's running and completed bouts: totals only. */
export interface PublicTeamScorers {
  rows: PublicTeamScorerRow[];
  /** What the cards added to the team's board over those bouts. */
  fromCards: number;
  /** The same of the score corrections. */
  fromCorrections: number;
  top: TopScorer | null;
}

/** The team page (`GET events/:eventSlug/tournaments/:tournamentSlug/teams/:teamSlug`). */
export interface PublicTeamPage {
  /**
   * The team's Tournament: its name for the page's way back, its status for its Share button (a
   * draft reaches a member of its club only, and a link to it opens for nobody else).
   */
  tournament: { name: string; status: string };
  team: PublicTeamOnPage;
  bouts: PublicTeamBout[];
  /** Null when no bout of the team has a table (ruling 723), or none was fought yet. */
  scorers: PublicTeamScorers | null;
}
