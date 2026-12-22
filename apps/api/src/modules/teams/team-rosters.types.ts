import type { ShownFinding, TeamComposition } from '@myclash/types/team-rules';
import type { RosterAsRead } from '@myclash/types/team-view';
import type { AcceptanceSent, RatingSent } from './composition/members-check';

/**
 * Several teams of one Tournament saved at once (`TeamRostersService`; migration 0344 `save_teams`,
 * ruling 1080.2): what a caller sends for each team, and what the check answers.
 *
 * LEFT TO THE CALLER'S SCHEMA. The owner does not ask these, and the database answers the first two with
 * no name in it (`database_refused`), the last two not at all:
 * - a size of 1 to 10: a new team with nobody on it is not asked at all, a roster only that its seats and
 *   Reserves are 10 at most;
 * - a name of 1 to 120 characters once trimmed;
 * - 1 to 32 teams, and at most 200 people in the list;
 * - each id in lower case, as the database answers it: what was read is compared as text.
 */

/** Who holds which Slot, the Reserves, and the Captain: the whole roster as it will be. */
export interface RosterToSave {
  seats: Array<{ position: number; personId: string }>;
  reserves: string[];
  captainPersonId: string | null;
}

/** The parts of any team. An absent part does not change; null clears the colour or the seed. */
interface TeamParts {
  color?: string | null;
  seed?: number | null;
  /**
   * The findings accepted, each as the organiser was shown it. A new team with no `roster` is judged for
   * its size alone, which nobody can accept: refused there.
   */
  accept?: ShownFinding[];
}

/** A team the Tournament has. `roster` or `accept` needs `expected`: the roster the caller read. */
export interface StoredTeamToSave extends TeamParts {
  teamId: string;
  name?: string;
  roster?: RosterToSave & { size: number };
  expected?: RosterAsRead;
}

/** A team to make: of its own size, or the Tournament's. */
export interface NewTeamToSave extends TeamParts {
  teamId: null;
  name: string;
  size?: number;
  roster?: RosterToSave;
}

export type TeamToSave = StoredTeamToSave | NewTeamToSave;

/** One team of the list as the check leaves it, in the order of the list. */
export interface CheckedTeam {
  /** Null: a team to make. */
  teamId: string | null;
  /** Its name after the save. */
  name: string;
  /** What a refusal calls it: its stored name; a new team's is the one sent. */
  called: string;
  size: number;
  /** The roster judged on the Team rules; null when no roster is sent, or with no rule. */
  composition: TeamComposition | null;
  /** HEMA Ratings could not be read: the members it names have no rating taken. */
  ratingsNotRead: boolean;
  /** What the write sends beside the roster. */
  ratings: RatingSent[];
  accepts: AcceptanceSent[];
}

export interface TeamsCheck {
  teams: CheckedTeam[];
  /** The stored rules cannot be read: no roster was judged. */
  rulesUnreadable: boolean;
  /** Every slug the Tournament holds. */
  slugs: string[];
}

/** One team of the list as saved. */
export interface SavedTeam {
  teamId: string;
  name: string;
  ratingsNotRead: boolean;
}
