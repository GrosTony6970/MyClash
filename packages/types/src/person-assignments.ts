/**
 * Where a Person of an Event is placed, as the API answers it
 * (`GET events/:eventId/persons/:personId/assignments`, optional `tournamentId`): the report the
 * remove-a-participant dialog reads before a force delete. Types only, on a subpath: it ships to
 * no page through the package root.
 */

/**
 * What names a bout that has no number (one made by hand): its round, for the window to say
 * "Longsword Open · Quarter Final" (ruled 2026-10-15). Only such a bout carries it.
 */
export interface BoutRound {
  roundToken: string | null;
  poolName: string | null;
  phaseType: string | null;
}

/** `poolName` names a Pool entry, and the Pool of a bout with no number. */
export interface AssignmentSummary extends Partial<BoutRound> {
  poolId?: string;
  slotId?: string;
  round?: number;
  position?: number;
  matchId?: string;
  label?: string;
  status?: string;
  role?: string;
  assignmentId?: string;
  scopeType?: string;
  scopeId?: string | null;
  tournamentId: string;
  tournamentName: string;
}

export interface BlockingMatchEntry extends Partial<BoutRound> {
  matchId: string;
  label: string;
  status: string;
  /** `fighter` for a bout of the Person's own, or of a team they are named on. */
  reason: 'fighter' | 'referee';
  /** With the round, on a bout with no number only. */
  tournamentName?: string;
}

/**
 * A team the Person is named on (slice 1c-2a, ruling 1107): a force delete empties this seat (the
 * seat stays, with no name) or takes them off the Reserves. The captain mark goes with it.
 */
export interface TeamSeat {
  teamName: string;
  tournamentId: string;
  tournamentName: string;
  /** The seat number, from 1; null for a Reserve. */
  position: number | null;
  captain: boolean;
}

export interface AssignmentReport {
  personId: string;
  pools: AssignmentSummary[];
  bracketSlots: AssignmentSummary[];
  matchesAsFighter: AssignmentSummary[];
  matchesAsReferee: AssignmentSummary[];
  refereeAssignments: AssignmentSummary[];
  teamSeats: TeamSeat[];
  blockingMatches: BlockingMatchEntry[];
  hasBlockingMatch: boolean;
}
