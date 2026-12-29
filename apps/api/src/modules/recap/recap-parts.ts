/**
 * What a person did at an Event, and whether it is over (rulings 1901, 1910 to 1912, 1925, 1929): the rules, as
 * plain functions over rows already read. `recap-reads.ts` holds the reads and `RecapPartsService` asks both.
 *
 * Only what the public can see counts: a row of a draft Tournament or of a draft Workshop, and every row of
 * a draft or test Event, is as if it did not exist.
 */
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { eventOpenWindow, hasClosed } from '../../common/event-open-window';
import { isOver } from '../../common/live-status';
import { type EndedBout, wasFought } from '../matches/forfeit-end-reason';
import { isWorkshopNews } from '../workshops/workshop-visibility';

/** Somebody with an account, at one Event. */
export interface RecapPerson {
  eventId: string;
  userId: string;
  /** The claimed `persons` row of the Event; null for a referee or instructor with a profile alone. */
  personId: string | null;
  /**
   * The claimed profile. Null means one thing from each reader: `readPeopleOfUser`, the account claimed
   * none; `readPeopleOfEvent`, none, or one with no duty and no Workshop at this Event, so never read null
   * there as "has no profile".
   */
  globalPersonId: string | null;
}

export interface RecapPart {
  did: { fought: boolean; refereed: boolean; followed: boolean; taught: boolean };
  over: boolean;
  /** In a Tournament, or with a team: that person gets no message (ruling 1925). */
  disqualified: boolean;
}

/** There is a recap to open: the person did something, and it is over. */
export const isReady = (part: RecapPart | undefined): boolean =>
  part !== undefined && part.over && Object.values(part.did).includes(true);

export const partKey = ({ eventId, userId }: Pick<RecapPerson, 'eventId' | 'userId'>): string =>
  `${eventId}:${userId}`;

// The rows, each as its select in `recap-reads.ts` names it.

type EventEmbed = { id: string; status: string; event_kind: string };

export type EventRow = EventEmbed & {
  start_date: string;
  end_date: string;
  timezone: string | null;
};

export type TournamentRow = { id: string; status: string; events: EventEmbed | null };

/** A finished bout, as "was it fought?" reads it. */
export type FoughtRow = EndedBout & { id: string };

export type EntryRow = {
  id: string;
  person_id: string;
  status: string;
  tournaments: TournamentRow | null;
};

/** A Tournament as a card names it. */
export type NamedTournamentRow = TournamentRow & { name: string; weapon: string | null };

export type TeamRow = {
  id: string;
  name: string;
  out_status: string | null;
  tournaments: NamedTournamentRow | null;
};

/** A bout a duty reaches, whatever its status. */
export type CrewBoutRow = FoughtRow & {
  pool_id: string | null;
  lice_id: string | null;
  status: string;
  phases: { tournaments: TournamentRow | null } | null;
};

export type SessionRow = {
  id: string;
  starts_at: string;
  ends_at: string | null;
  status: string;
};

export type WorkshopRow = {
  id: string;
  status: string;
  duration_minutes: number | null;
  events: EventEmbed | null;
};

/** A confirmed seat. `user_id` holds a `persons.id`. */
export type SeatRow = {
  id: string;
  user_id: string;
  workshop_session_id: string;
  checked_in_at: string | null;
  check_in_source: string | null;
  workshop_sessions: (SessionRow & { workshops: WorkshopRow | null }) | null;
};

export type TaughtRow = {
  id: string;
  global_person_id: string;
  workshops: (WorkshopRow & { workshop_sessions: SessionRow[] }) | null;
};

/** An entry, with the finished bouts of it. */
export interface EntryWithBouts {
  entry: EntryRow;
  bouts: readonly FoughtRow[];
}

/** A team somebody sits in now (`seated`), or fought for and left, with the finished bouts they fought for it. */
export interface TeamWithBouts<Row extends FoughtRow = FoughtRow> {
  team: TeamRow;
  seated: boolean;
  bouts: readonly Row[];
}

/** The rows of one person at one Event. */
export interface PersonRows {
  event: EventRow;
  entries: readonly EntryWithBouts[];
  teams: readonly TeamWithBouts[];
  crewBouts: readonly CrewBoutRow[];
  seats: readonly SeatRow[];
  /** The sessions in which somebody, whoever it is, was ticked present by hand. */
  tickedByHand: ReadonlySet<string>;
  taught: readonly TaughtRow[];
}

/** The entries that make somebody wait for a Tournament, fought or not. A waiting list is not one (1911). */
const IN_STATUSES = ['registered', 'checked_in'];
const OVER_BOUT_STATUSES = ['completed', 'voided'];

/** The crew of this bout worked: it is finished, and it was fought. */
export const wasRefereed = (bout: CrewBoutRow): boolean =>
  bout.status === 'completed' && wasFought(bout);

const isHeld = (session: SessionRow | null): session is SessionRow =>
  session !== null && session.status !== 'cancelled';

/**
 * Was the holder of this confirmed seat there (ruling 1912)? Once somebody was ticked by hand in the session, a tick
 * is needed. The arrival desk's ticks are left out of `tickedByHand`: they prove nothing about a Workshop of the
 * next day. A tick taken away by hand says "not there" of that person, and asks no tick of the others.
 */
export const wasThere = (
  seat: Pick<SeatRow, 'workshop_session_id' | 'checked_in_at' | 'check_in_source'>,
  tickedByHand: ReadonlySet<string>,
): boolean =>
  seat.checked_in_at !== null ||
  (seat.check_in_source !== 'hand' && !tickedByHand.has(seat.workshop_session_id));

export const wasFollowed = (seat: SeatRow, tickedByHand: ReadonlySet<string>): boolean =>
  isHeld(seat.workshop_sessions) && wasThere(seat, tickedByHand);

/** The sessions of a Workshop that were not cancelled. */
export const heldSessions = ({ workshops }: TaughtRow): SessionRow[] =>
  (workshops?.workshop_sessions ?? []).filter(isHeld);

/** How long a session was planned for, in ms: to its own end, else the length of its Workshop, else not known. */
export function plannedLengthOf(session: SessionRow, workshop: WorkshopRow | null): number | null {
  if (session.ends_at !== null) return Date.parse(session.ends_at) - Date.parse(session.starts_at);
  const minutes = workshop?.duration_minutes ?? null;
  return minutes === null ? null : minutes * 60_000;
}

/** When a session ends: after its planned length, else with the Event. */
function endOfSession(
  session: SessionRow,
  workshop: WorkshopRow | null,
  event: EventRow,
): number | undefined {
  const length = plannedLengthOf(session, workshop);
  if (length !== null) return Date.parse(session.starts_at) + length;
  return eventOpenWindow(event)?.closesAt.getTime();
}

/** The rows of what the public can see. */
function publicRows(rows: PersonRows): PersonRows {
  return {
    ...rows,
    entries: rows.entries.filter(({ entry }) => isPublicTournamentEmbed(entry.tournaments)),
    teams: rows.teams.filter(({ team }) => isPublicTournamentEmbed(team.tournaments)),
    crewBouts: rows.crewBouts.filter((bout) => isPublicTournamentEmbed(bout.phases?.tournaments)),
    seats: rows.seats.filter((seat) => isWorkshopNews(seat.workshop_sessions?.workshops)),
    taught: rows.taught.filter(({ workshops }) => isWorkshopNews(workshops)),
  };
}

function partIsOver(rows: PersonRows, now: Date): boolean {
  // Its last day is over too: by itself an Event completes one day later, after the message (ruling 1986).
  if (isOver(rows.event.status) || hasClosed(rows.event, now)) return true;
  const isDone = (tournament: TournamentRow | null | undefined) =>
    tournament?.status === 'completed';
  const hasEnded = (session: SessionRow, workshop: WorkshopRow | null) =>
    (endOfSession(session, workshop, rows.event) ?? Infinity) <= now.getTime();
  return (
    rows.entries.every(
      ({ entry, bouts }) =>
        isDone(entry.tournaments) || !(IN_STATUSES.includes(entry.status) || bouts.some(wasFought)),
    ) &&
    rows.teams.every(
      // A team that is out counts as a withdrawn entry: only a bout fought for it makes somebody wait.
      ({ team, seated, bouts }) =>
        isDone(team.tournaments) ||
        !((seated && team.out_status === null) || bouts.some(wasFought)),
    ) &&
    // A Swiss phase finished early leaves bouts that nobody fights: the Tournament decides then.
    rows.crewBouts.every(
      (bout) => OVER_BOUT_STATUSES.includes(bout.status) || isDone(bout.phases?.tournaments),
    ) &&
    rows.seats.every(
      ({ workshop_sessions: session }) => !isHeld(session) || hasEnded(session, session.workshops),
    ) &&
    rows.taught.every((row) =>
      heldSessions(row).every((session) => hasEnded(session, row.workshops)),
    )
  );
}

export function partOf(all: PersonRows, now: Date): RecapPart {
  const rows = publicRows(all);
  return {
    did: {
      fought: [...rows.entries, ...rows.teams].some(({ bouts }) => bouts.some(wasFought)),
      refereed: rows.crewBouts.some(wasRefereed),
      followed: rows.seats.some((seat) => wasFollowed(seat, rows.tickedByHand)),
      taught: rows.taught.some((row) => heldSessions(row).length > 0),
    },
    over: partIsOver(rows, now),
    disqualified:
      rows.entries.some(({ entry }) => entry.status === 'disqualified') ||
      rows.teams.some(({ team, seated }) => seated && team.out_status === 'disqualified'),
  };
}
