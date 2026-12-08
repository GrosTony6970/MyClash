import { foldClock, type ClockMove, type ClockMoveType } from '@myclash/rules';
import { DEFAULT_SIDE_COLORS, type SideColors } from '../events/side-colors';

export type RefereeRole = 'arbitre_declarant' | 'arbitre_assesseur' | 'arbitre_table';
export type RefereeCard = 'yellow' | 'red' | 'black';

export interface RefereeAssignmentInput {
  matchId: string;
  userId: string;
  role: RefereeRole | string | null;
  eventId?: string | null;
  eventName?: string | null;
  tournamentId?: string | null;
  tournamentName?: string | null;
  /** The tournament's configured fighter-side colour tokens. */
  sideColors?: SideColors | null;
  weapon?: string | null;
  scheduledAt?: string | null;
  // Phase/round metadata used to break refereed matches down by type
  // (Pool vs bracket tier) in the referee profile tree. poolNumber is
  // 1-indexed; bracketRound is bracket_slots.round (0 = play-in);
  // bracketSize is the phase's bracket size (for the round-tier label).
  phaseType?: string | null;
  poolNumber?: number | null;
  bracketRound?: number | null;
  bracketSize?: number | null;
}

export interface RefereeMatchDurationInput {
  matchId: string;
  durationActiveMs: number | null;
  events?: RefereeMatchEventInput[];
}

export interface RefereeMatchEventInput {
  type: string;
  occurredAt: string;
  adjustmentMs?: number | null;
  /** Breaks a tie of two rows of one moment, as the clock does. */
  sequence?: number;
}

export interface RefereePenaltyInput {
  matchId: string;
  card: RefereeCard | string;
  voided: boolean;
}

/** A protest made on a Match. It counts for the Match's declarant referee, as a card does. */
export interface RefereeProtestInput {
  matchId: string;
  voided: boolean;
}

export interface RefereeBuddyInput {
  userId: string;
  displayName: string | null;
}

export interface RefereeSkillInfo {
  skillId: string;
  skillName: string;
  skillColor: string;
}

/** A duel bout's duels won and its flag, for `boardOf` (call 37); none on an unresolved match. */
type DuelBoard<Wins> = { redRoundWins: Wins; blueRoundWins: Wins; duels: boolean };
/**
 * Per-match side identity and result. `winner` is resolved upstream from the stored
 * winner (`winner_registration_id` or `winner_team_id`) — NOT by comparing the scores, which would
 * mis-call forfeits (won on a lower score) and draws (equal, no winner).
 */
export interface MatchFighters extends DuelBoard<number> {
  redName: string | null;
  blueName: string | null;
  redScore: number | null;
  blueScore: number | null;
  winner: 'red' | 'blue' | null;
}

export interface RefereeStatsInput {
  userId: string;
  assignments: RefereeAssignmentInput[];
  durations: RefereeMatchDurationInput[];
  penalties: RefereePenaltyInput[];
  /** Protests made on the referee's Matches. Private (ruling 850): read for the history only. */
  protests?: RefereeProtestInput[];
  buddiesByUserId?: Record<string, RefereeBuddyInput>;
  includePrivateDetails?: boolean;
  skillsByRole?: Map<string, RefereeSkillInfo>;
  /** Per-match fighters, scores and winner (private/`/me` path only). */
  matchFightersByMatchId?: Map<string, MatchFighters>;
}

/** A referee who officiated the same match as the viewer, with their skill. */
export interface RefereeCoRefereeEntry {
  personId: string;
  name: string | null;
  skillId: string | null;
  skillName: string | null;
  skillColor: string | null;
}

export interface RefereeHistoryEntry extends DuelBoard<number | null> {
  matchId: string;
  role: string | null;
  eventId: string | null;
  eventName: string | null;
  tournamentId: string | null;
  tournamentName: string | null;
  /**
   * The tournament's configured fighter-side colour tokens, so the profile
   * paints each assignment in the organiser's palette rather than red/blue.
   */
  sideColors: SideColors;
  weapon: string | null;
  scheduledAt: string | null;
  durationMs: number;
  skillId: string | null;
  skillName: string | null;
  skillColor: string | null;
  phaseType: string | null;
  poolNumber: number | null;
  bracketRound: number | null;
  bracketSize: number | null;
  /** Cards issued in this match, counted only when the ref was declarant
   *  (mirrors the top-level `cards` semantics) — lets the FE sum cards per
   *  event when the stat panel is scoped to a single event. */
  cards: { yellow: number; red: number; black: number };
  /** Protests faced in this match, counted as cards are (declarant only, voided ones aside).
   *  Private: only the history carries it, and only the referee and organisers read it. */
  protests: number;
  /** Other referees on the same match (excludes the viewer), each with their
   *  referee skill. Deduped by personId, stably ordered. */
  coReferees: RefereeCoRefereeEntry[];
  /** Fighter display names for this match (null when unresolved). */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** Final score per side, and which side won. All null when the match could
   *  not be resolved; `winner` is also null on a draw or an undecided match. */
  redScore: number | null;
  blueScore: number | null;
  winner: 'red' | 'blue' | null;
}

export interface RefereeStats {
  totalMatches: number;
  averageRefereeTimeMs: number;
  /** Mean time of the Matches held in each role; 0 for a role never held. A Match held in two
   *  roles counts in both. */
  averageTimeMsByRole: Record<RefereeRole, number>;
  /** Distinct events the referee has officiated at (counted from assignments). */
  eventsWorked: number;
  roles: Record<RefereeRole, number>;
  cards: Record<RefereeCard, number>;
  bestBuddies: Array<{ userId: string; displayName: string | null; matchesTogether: number }>;
  history?: RefereeHistoryEntry[];
}

const ROLE_KEYS: RefereeRole[] = ['arbitre_declarant', 'arbitre_assesseur', 'arbitre_table'];
const CARD_KEYS: RefereeCard[] = ['yellow', 'red', 'black'];

export function buildRefereeStats(input: RefereeStatsInput): RefereeStats {
  const mine = input.assignments.filter((assignment) => assignment.userId === input.userId);
  const matchIds = new Set(mine.map((assignment) => assignment.matchId));
  const declarantMatchIds = declarantMatchIdsOf(input.assignments, input.userId);
  const durationByMatch = new Map(
    input.durations.map((duration) => [duration.matchId, resolveDurationMs(duration)]),
  );
  const roles = { arbitre_declarant: 0, arbitre_assesseur: 0, arbitre_table: 0 };

  for (const assignment of mine) {
    if (isRefereeRole(assignment.role)) roles[assignment.role] += 1;
  }

  const averageRefereeTimeMs = averageTimeOf(matchIds, durationByMatch);
  const averageTimeMsByRole = averageTimeByRole(mine, durationByMatch);

  const eventsWorked = new Set(
    mine.map((assignment) => assignment.eventId).filter((id): id is string => Boolean(id)),
  ).size;

  const cards = { yellow: 0, red: 0, black: 0 };
  const cardsByMatch = new Map<string, { yellow: number; red: number; black: number }>();
  for (const penalty of input.penalties) {
    if (penalty.voided || !declarantMatchIds.has(penalty.matchId)) continue;
    if (!isRefereeCard(penalty.card)) continue;
    cards[penalty.card] += 1;
    const perMatch = cardsByMatch.get(penalty.matchId) ?? { yellow: 0, red: 0, black: 0 };
    perMatch[penalty.card] += 1;
    cardsByMatch.set(penalty.matchId, perMatch);
  }

  const protestsByMatch = protestsFacedBy(declarantMatchIds, input.protests ?? []).byMatch;

  // Single source of truth for "who else was on this match" — reused by both
  // the buddy aggregate and the per-match co-referee history below.
  const assignmentsByMatch = new Map<string, RefereeAssignmentInput[]>();
  for (const assignment of input.assignments) {
    const bucket = assignmentsByMatch.get(assignment.matchId);
    if (bucket) bucket.push(assignment);
    else assignmentsByMatch.set(assignment.matchId, [assignment]);
  }

  const buddyCounts = new Map<string, number>();
  for (const matchId of matchIds) {
    for (const assignment of assignmentsByMatch.get(matchId) ?? []) {
      if (assignment.userId === input.userId) continue;
      buddyCounts.set(assignment.userId, (buddyCounts.get(assignment.userId) ?? 0) + 1);
    }
  }

  const bestBuddies = [...buddyCounts.entries()]
    .map(([userId, matchesTogether]) => ({
      userId,
      displayName: input.buddiesByUserId?.[userId]?.displayName ?? null,
      matchesTogether,
    }))
    .sort((a, b) => b.matchesTogether - a.matchesTogether || a.userId.localeCompare(b.userId))
    .slice(0, 5);

  return {
    totalMatches: matchIds.size,
    averageRefereeTimeMs,
    averageTimeMsByRole,
    eventsWorked,
    roles,
    cards,
    bestBuddies,
    ...(input.includePrivateDetails
      ? {
          history: mine.map((assignment): RefereeHistoryEntry => {
            const skill =
              assignment.role && input.skillsByRole
                ? (input.skillsByRole.get(assignment.role) ?? null)
                : null;
            const fighters = input.matchFightersByMatchId?.get(assignment.matchId) ?? null;
            return {
              matchId: assignment.matchId,
              role: assignment.role,
              eventId: assignment.eventId ?? null,
              eventName: assignment.eventName ?? null,
              tournamentId: assignment.tournamentId ?? null,
              tournamentName: assignment.tournamentName ?? null,
              sideColors: assignment.sideColors ?? DEFAULT_SIDE_COLORS,
              weapon: assignment.weapon ?? null,
              scheduledAt: assignment.scheduledAt ?? null,
              durationMs: durationByMatch.get(assignment.matchId) ?? 0,
              skillId: skill?.skillId ?? null,
              skillName: skill?.skillName ?? null,
              skillColor: skill?.skillColor ?? null,
              phaseType: assignment.phaseType ?? null,
              poolNumber: assignment.poolNumber ?? null,
              bracketRound: assignment.bracketRound ?? null,
              bracketSize: assignment.bracketSize ?? null,
              cards: cardsByMatch.get(assignment.matchId) ?? { yellow: 0, red: 0, black: 0 },
              protests: protestsByMatch.get(assignment.matchId) ?? 0,
              coReferees: buildCoReferees(assignmentsByMatch.get(assignment.matchId) ?? [], input),
              redFighterName: fighters?.redName ?? null,
              blueFighterName: fighters?.blueName ?? null,
              redScore: fighters?.redScore ?? null,
              blueScore: fighters?.blueScore ?? null,
              redRoundWins: fighters?.redRoundWins ?? null,
              blueRoundWins: fighters?.blueRoundWins ?? null,
              duels: fighters?.duels ?? false,
              winner: fighters?.winner ?? null,
            };
          }),
        }
      : {}),
  };
}

/** Mean time of the given Matches, each counted once; a Match with no recorded time counts as 0. */
function averageTimeOf(matchIds: Iterable<string>, durationByMatch: Map<string, number>): number {
  const durations = [...new Set(matchIds)].map((matchId) => durationByMatch.get(matchId) ?? 0);
  return durations.length === 0
    ? 0
    : Math.round(durations.reduce((sum, value) => sum + value, 0) / durations.length);
}

/** Mean time of the Matches held in each role; a Match held in two roles counts in both. */
function averageTimeByRole(
  mine: RefereeAssignmentInput[],
  durationByMatch: Map<string, number>,
): Record<RefereeRole, number> {
  const of = (role: RefereeRole) =>
    averageTimeOf(
      mine.filter((a) => a.role === role).map((a) => a.matchId),
      durationByMatch,
    );
  return {
    arbitre_declarant: of('arbitre_declarant'),
    arbitre_assesseur: of('arbitre_assesseur'),
    arbitre_table: of('arbitre_table'),
  };
}

/** The Matches `userId` led as declarant referee: the ones their cards and protests count on. */
export function declarantMatchIdsOf(
  assignments: RefereeAssignmentInput[],
  userId: string,
): Set<string> {
  return new Set(
    assignments
      .filter(
        (assignment) => assignment.userId === userId && assignment.role === 'arbitre_declarant',
      )
      .map((assignment) => assignment.matchId),
  );
}

/** Protests a referee faced: those on the Matches they led, voided ones aside. */
export function protestsFacedBy(
  declarantMatchIds: ReadonlySet<string>,
  protests: RefereeProtestInput[],
): { total: number; byMatch: Map<string, number> } {
  const byMatch = new Map<string, number>();
  let total = 0;
  for (const protest of protests) {
    if (protest.voided || !declarantMatchIds.has(protest.matchId)) continue;
    total += 1;
    byMatch.set(protest.matchId, (byMatch.get(protest.matchId) ?? 0) + 1);
  }
  return { total, byMatch };
}

/** Resolve the co-referees on a match: every assignment except the viewer's,
 *  deduped by personId (a ref may hold two roles on one match) and stably
 *  ordered so downstream output is deterministic. Skill fields resolve to null
 *  when the role is a custom skill absent from `skillsByRole` (or null). */
function buildCoReferees(
  matchAssignments: RefereeAssignmentInput[],
  input: RefereeStatsInput,
): RefereeCoRefereeEntry[] {
  const byPerson = new Map<string, RefereeCoRefereeEntry>();
  for (const assignment of matchAssignments) {
    if (assignment.userId === input.userId) continue;
    if (byPerson.has(assignment.userId)) continue;
    const skill =
      assignment.role && input.skillsByRole
        ? (input.skillsByRole.get(assignment.role) ?? null)
        : null;
    byPerson.set(assignment.userId, {
      personId: assignment.userId,
      name: input.buddiesByUserId?.[assignment.userId]?.displayName ?? null,
      skillId: skill?.skillId ?? assignment.role ?? null,
      skillName: skill?.skillName ?? null,
      skillColor: skill?.skillColor ?? null,
    });
  }
  return [...byPerson.values()].sort(
    (a, b) =>
      (a.skillName ?? '').localeCompare(b.skillName ?? '') ||
      (a.name ?? '').localeCompare(b.name ?? '') ||
      a.personId.localeCompare(b.personId),
  );
}

function isRefereeRole(value: unknown): value is RefereeRole {
  return typeof value === 'string' && (ROLE_KEYS as string[]).includes(value);
}

function isRefereeCard(value: unknown): value is RefereeCard {
  return typeof value === 'string' && (CARD_KEYS as string[]).includes(value);
}

function resolveDurationMs(input: RefereeMatchDurationInput): number {
  if (typeof input.durationActiveMs === 'number') return Math.max(0, input.durationActiveMs);
  return replayDuration(input.events ?? []);
}

/** The rows `foldClock` folds; a bout's other rows (`round_advance`, …) move no clock. */
const CLOCK_MOVES: ReadonlySet<string> = new Set<ClockMoveType>([
  'start',
  'halt',
  'resume',
  'end',
  'reopen',
  'reset_clock',
  'adjust_time',
  'reset_match',
  'level_resolution',
]);

/**
 * The clock's time from its rows, by the clock's own fold and in the clock's own order: by time,
 * then by sequence (`ClockService.getClockState`). A second fold here sorted by time alone, and a
 * press placed at the time of the row before it (a press sent late) could sort a Resume before
 * its Halt: the time that ran after it was lost.
 */
function replayDuration(events: RefereeMatchEventInput[]): number {
  const ordered = [...events].sort(
    (a, b) =>
      Date.parse(a.occurredAt) - Date.parse(b.occurredAt) || (a.sequence ?? 0) - (b.sequence ?? 0),
  );
  const moves = ordered.filter((event) => CLOCK_MOVES.has(event.type)) as ClockMove[];
  return foldClock(moves).activeMs;
}
