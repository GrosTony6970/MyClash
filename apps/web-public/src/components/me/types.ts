// Shared client types for the redesigned /me personal space. Mirror the API
// shapes returned by the `me` module + the per-event my-schedule endpoint.

import type { EventKind, PhotoMode } from '@myclash/types';
import type { PoolTier } from '@myclash/types/tournament-format';

export interface ScheduleMatch {
  id: string;
  roundCode: string;
  status: string;
  scheduledAt: string | null;
  /** The bout's planned length in minutes, from the Event's planner sheet or the
   *  bout's own override (ADR-018). Null when the API could not read the sheet:
   *  no length is invented for it, and the bout ends at `fallbackEndsAt`, if any. */
  durationMinutes: number | null;
  /** Where the bout ends when it has no length: its next bout on the piste, or the
   *  day's next break or admin bar — the API's fallback, never a second length.
   *  Null when nothing follows it that day; absent in a copy cached before the
   *  API sent it. */
  fallbackEndsAt?: string | null;
  opponentName: string | null;
  /** Her team, when she fights the bout as a member of one: then the side, scores and result
   *  are the team's. Null for her own bout; absent in a copy cached before the API sent it. */
  teamName?: string | null;
  redScore: number;
  blueScore: number;
  /** A series of duels' duels won (the bout's round wins), and whether the bout's own copy runs
   *  one (slice 6, call 37): the schedule prints `boardOf`. Absent in a copy cached before the
   *  API sent them: the bout prints its scores. */
  redRoundWins?: number;
  blueRoundWins?: number;
  duels?: boolean;
  /** Result from this person's side, decided server-side from the recorded winner. Null
   *  while the bout is unfinished; absent in a copy cached before the API sent it. */
  outcome?: 'win' | 'loss' | 'draw' | null;
  isRed: boolean;
  /** The tournament's configured fighter-side colour tokens. Per match, since a
   *  personal schedule spans tournaments with different palettes. */
  sideColors?: { red: string; blue: string } | null;
  /** The bout's Pool — the key into `PersonSchedule.poolSpans`. Null for a Swiss or
   *  bracket bout; absent in a copy cached before the API sent it. */
  poolId?: string | null;
  /** The pool round of that Pool (0313): its header ends with its own round's bar. Absent in a
   *  copy cached before the rounds, which reads as round 1 (`phaseEndKey`). */
  poolRound?: number | null;
  /** That Pool's level in a round with levels (S2 part 3). Null or absent otherwise, and in a copy
   *  cached before the levels. */
  poolTier?: PoolTier | null;
  poolName: string | null;
  tournamentName: string | null;
  /** Tournament (competition) id — pairs with `phase` to key the scheduled
   *  programme block, so the section header ends no earlier than the block's end
   *  (e.g. 11:30). Null when unresolved. */
  tournamentId: string | null;
  /** The Tournament's address, to read its whole Pools. Absent in a copy cached before the API sent it. */
  tournamentSlug?: string | null;
  /** Coarse programme phase for block lookup — the PROGRAMME taxonomy, which
   *  carries `swiss` as a 4th token. Null unknown. */
  phase: 'pool' | 'swiss' | 'bracket' | null;
  /** The bout's phase — the key into `PersonSchedule.phaseSpans` for a bracket or Swiss bout.
   *  Absent in a copy cached before the API sent it. */
  phaseId?: string;
  liceName: string | null;
}

export interface RefereeSlot {
  /** referee_assignments.id — stable render key. `matchId` is '' for every
   *  pool-/lice-scoped row, so it cannot serve as one. */
  id: string;
  matchId: string;
  roundCode: string;
  scheduledAt: string | null;
  /** The duty's planned window, worked out by the API from the Matches it covers
   *  (its own Match, or its Pool's placed Matches). Null when nothing is placed. */
  startsAt: string | null;
  endsAt: string | null;
  role: string;
  poolName: string | null;
  poolId: string | null;
  tournamentName: string | null;
  tournamentSlug: string | null;
  liceName: string | null;
  /** 'pool' | 'play_in' | 'final' | 'semi_final' | 'quarter_final' | 'round_of' | 'swiss' | null */
  matchKind: string | null;
  roundOfCount: number | null;
  /** Which Swiss round, for matchKind === 'swiss'. Keys the per-round referee
   *  card — without it five rounds of duty fold into one. */
  swissRound: number | null;
  bracketSlotId: string | null;
  skillName: string | null;
  skillColor: string | null;
  /** For a whole-pool role (e.g. "Déclarant"), the number of matches in the pool
   *  the person covers, so the card shows the real bout count instead of "1". */
  poolMatchCount: number | null;
}

export interface WorkshopEnrollment {
  /** workshop_sessions.id (the enrolled session), NOT the parent workshop id. */
  workshopId: string;
  /** Parent workshop slug — deep-links to the workshop in the Workshops tab. */
  workshopSlug: string | null;
  workshopName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  location: string | null;
  /** A seat, or a place on the waitlist (the viewer's own schedule only). Absent in a
   *  copy cached before the API sent it: read as a seat. */
  status?: 'confirmed' | 'waitlisted';
  /** The session was cancelled: struck through, no clash, holds nothing (rulings 526, 529).
   *  Absent in a copy cached before the API sent it: read as not cancelled. */
  sessionCancelled?: boolean;
  /** Who teaches it, less any instructor who hides their Workshops (ruling 132). Absent in a
   *  copy cached before the API sent it: no names. */
  instructorNames?: string[];
}

/** A session the person teaches. `sessionId` is the id space of `WorkshopEnrollment.workshopId`. */
export interface WorkshopTeachingSession {
  sessionId: string;
  workshopSlug: string | null;
  workshopName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  location: string | null;
  sessionCancelled: boolean;
}

/** One of the fighter's Pools, from its earliest placed bout to the later of the planned
 *  end of its last, whoever fights them, and the end of the Pool's programme bar — a
 *  fighter is busy for all of it. Null times where the API could not work them out. */
export interface PoolSpan {
  poolId: string;
  poolName: string | null;
  tournamentName: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

/** One of the fighter's bracket or Swiss phases, from its earliest placed bout, whoever fights
 *  it, to the planned end of its last — or, in a bracket, to the end of the bout that put the
 *  fighter out (operator, 2026-11-23). Null times where the API could not work them out. */
export interface PhaseSpan {
  phaseId: string;
  kind: 'bracket' | 'swiss';
  tournamentName: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

/**
 * A person's schedule at one Event (`GET …/my-schedule`, and a person's page): the ONE client
 * copy of the API's shape. The guest page, the person page and the personal space all read it.
 */
export interface PersonSchedule {
  personId: string;
  /** The Event's IANA zone: the clock the day headings are measured on. Absent in a copy cached
   *  before the API sent it. */
  timezone?: string | null;
  matches: ScheduleMatch[];
  /** The Pools of `matches`. Absent in a copy cached before the API sent it. */
  poolSpans?: PoolSpan[];
  /** The bracket and Swiss phases of `matches`. Absent in a copy cached before the API sent it. */
  phaseSpans?: PhaseSpan[];
  refereeSlots: RefereeSlot[];
  workshops: WorkshopEnrollment[] | null;
  /** The sessions the person teaches; null = hidden with `workshops` (ruling 132). Absent in a
   *  copy cached before the API sent it. */
  teaching?: WorkshopTeachingSession[] | null;
  /** Sessions whose instructor refused the viewer (their own schedule only). Absent in a
   *  copy cached before the API sent it. */
  refusedWorkshopIds?: string[];
}

/** A non-commitment programme block (lunch, ceremony, registration…) shown as
 *  context within a schedule day. `start`/`end` are resolved to UTC ISO from the
 *  block's wall-clock time + the event timezone. */
export interface ProgrammeContextRow {
  id: string;
  label: string;
  start: string;
  end: string | null;
  /** 'admin' | 'break' — selects the default accent when there's no colorHex. */
  blockType: string;
  /** Organiser-chosen "#rrggbb" tint for the bar; null = DEFAULT_BLOCK_ACCENT. */
  colorHex: string | null;
}

export interface MyEventInfo {
  id: string;
  slug: string;
  name: string;
  startDate: string | null;
  endDate: string | null;
  status: string;
  timezone: string | null;
  /** 'standard' | 'club' — the API drops test events from /me entirely. */
  kind: EventKind;
  /** The Event's photo mode, or null when this build does not know it (slice 6a). */
  photoMode: PhotoMode | null;
}

export interface MyEventTournament {
  id: string;
  slug: string;
  name: string;
  weapon: string | null;
  registered: boolean;
  registrationId: string | null;
  poolName: string | null;
  /** Her Pool's level in a round with levels (S2 part 3); null or absent otherwise. */
  poolTier?: PoolTier | null;
  /**
   * Swiss progress for this fighter's tournament — rounds done out of rounds
   * configured. Both null when the tournament has no Swiss phase.
   *
   * Deliberately NOT their points: those belong to SwissStandingsService, and a
   * second implementation here would be a second owner of the scoring.
   */
  swissRoundsCompleted: number | null;
  swissRoundCount: number | null;
  seed: number | null;
  bibNumber: number | null;
  /**
   * Her team, in a team Tournament she holds a live seat in, or fought in and left (`registered`,
   * with no `registrationId`). `position` is her Seat, the one she held for a team she left; null for
   * a Reserve. Null for a Fighter's entry.
   */
  team: { id: string; name: string; position: number | null } | null;
}

export interface MyEventRefereeOf {
  /** referee_assignments.id — stable render key (a pool-scoped duty carries no
   *  match id, so two pool duties would otherwise collide). */
  id: string;
  tournamentName: string | null;
  poolName: string | null;
  role: string | null;
  /** Your own name as the public pages write it; null when none is known. */
  refereeName: string | null;
  skillName: string | null;
  skillColor: string | null;
  liceName: string | null;
  venueName: string | null;
  /** 'pool' | 'play_in' | 'final' | 'semi_final' | 'quarter_final' | 'round_of' | 'swiss' | null */
  matchKind: string | null;
  roundOfCount: number | null;
  /** Which Swiss round, for matchKind === 'swiss'. Null otherwise. */
  swissRound: number | null;
  /** Bracket slot id for match-scoped assignments (null otherwise) — used to
   *  self-highlight the viewer's own bracket match. */
  bracketSlotId: string | null;
  startsAt: string | null;
  endsAt: string | null;
}

/** A workshop the signed-in user TEACHES at the event (mirrors the API shape).
 *  Distinct from `WorkshopEnrollment` (a workshop the user attends). */
export interface MyEventWorkshopTeaching {
  workshopId: string;
  /** The session taught; one row per session. Null: the Workshop has no session yet. */
  sessionId: string | null;
  workshopSlug: string | null;
  workshopName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  location: string | null;
  /** The session was cancelled: struck through (ruling 526). Absent in an older copy. */
  sessionCancelled?: boolean;
}

export interface MyEvent {
  event: MyEventInfo;
  roles: {
    isCompetitor: boolean;
    isReferee: boolean;
    isWorkshopParticipant: boolean;
    isInstructor: boolean;
  };
  tournaments: MyEventTournament[];
  refereeOf: MyEventRefereeOf[];
  /** Workshops the user teaches at this event (empty for roster-only instructors). */
  workshopsTeaching: MyEventWorkshopTeaching[];
  counts: { matches: number; refereeSlots: number; workshops: number };
  /** She sent photos to this Event from her personal space: its Photos tab shows (slice 6b). */
  hasMyPhotos: boolean;
  /** Her part of the Event is over and gives a recap (ruling 1907). Absent in a copy kept before the
   *  API sent it: no recap. */
  recapReady?: boolean;
}

export interface UpcomingItem {
  kind: 'fight' | 'referee';
  eventId: string;
  eventSlug: string;
  eventName: string;
  eventTimezone: string | null;
  scheduledAt: string;
  matchId: string;
  roundCode: string;
  tournamentName: string | null;
  poolName: string | null;
  liceName: string | null;
  opponentName: string | null;
  /** Her team, for a bout she fights as a member of one; null otherwise. */
  teamName: string | null;
  isRed: boolean | null;
  role: string | null;
}

/** `GET /me/upcoming`: her soonest items, and whether an Event could not be read (ruling 1143). */
export interface UpcomingAnswer {
  items: UpcomingItem[];
  partial: boolean;
}
