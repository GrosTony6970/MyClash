// FE mirror of the API payload (apps/api/src/modules/staff/live-board-payload.ts).
// Kept structurally identical so the poll response drops straight into row
// state. There is no shared package copy — diff the two files whenever either
// side changes.

import type { ListBoard } from '@myclash/types/screen-board';

export interface BoardReferee {
  name: string;
  roleLabel: string | null;
  /**
   * A design ColorToken ('slate', 'amber', …) from `referee_skills.color` —
   * NOT a hex value. Render it through a token→class map; never interpolate it
   * into a style attribute.
   */
  roleColor: string;
  status: string;
}

/**
 * A bout on the board. Its board fields (`ListBoard`, slice 6): a running duel bout shows its open
 * duel's points with the pill "Duel N of M · a–b", a finished one its duels won (call 44).
 */
export interface BoardMatch extends ListBoard {
  id: string;
  /** The Fighter's or the team's name; null while the side is not known. */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** A team side's colour name, for its chip (call 6); null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  redScore: number;
  blueScore: number;
  /** Raw `matches.status`; worded by `statusLabel('match', …)` of @myclash/ui. */
  status: string;
  round: number | null;
  /** The bout's code (`LSW-P4-M01`), never its stored label. */
  roundCode: string;
  scheduledAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  poolName: string | null;
  tournamentName: string | null;
  phaseType: string | null;
  /**
   * How long this bout is planned to take, in minutes: the Event's sheet for its
   * kind of bout, or the Match's own override (ADR-018). What overrun, late and
   * the projected finish measure it against.
   */
  plannedDurationMinutes: number;
  referees: BoardReferee[];
}

export interface BoardScorerPeer {
  accountId: string;
  name: string;
  lastSeenAt: string | null;
}

export interface BoardScorer {
  accountId: string;
  name: string;
  username: string | null;
  status: string | null;
  lastSeenAt: string | null;
  /** Always `others.length`. */
  otherCount: number;
  others: BoardScorerPeer[];
}

export interface BoardHealth {
  outboxDepth: number;
  oldestPendingAgeSec: number;
  rejectedCount: number;
  /**
   * Signed ms the tablet clock is AHEAD of the server at its last heartbeat.
   * `null` = never measured, which is NOT zero — see `isClockSkewed`.
   */
  clockSkewMs: number | null;
}

export interface BoardAttention {
  reason: 'medic' | 'head_ref' | 'dispute';
}

/** A winner the table decided by hand, until an organiser acknowledges it (ruling 2056). */
export interface BoardDecision {
  /** The record, which the acknowledgement names. */
  id: string;
  matchId: string;
  /** The bout's code. */
  label: string;
  winnerName: string | null;
  reason: string | null;
}

export interface BoardPlace {
  id: string;
  name: string;
}

export interface BoardQueueEntry {
  matchId: string;
  label: string;
  scheduledAt: string | null;
}

export interface BoardRow {
  lice: {
    id: string;
    name: string;
    sortOrder: number;
    locationLabel: string | null;
    colorHex: string | null;
    venue: BoardPlace | null;
    area: BoardPlace | null;
  };
  currentMatch: BoardMatch | null;
  scorer: BoardScorer | null;
  health: BoardHealth | null;
  attention: BoardAttention | null;
  /** Beside the call, never in its place: a medic call and a decision show together. */
  decisions: BoardDecision[];
  /** Always `queue[0] ?? null`. */
  nextUp: { matchId: string; label: string } | null;
  queue: BoardQueueEntry[];
  lastCompleted: { matchId: string; label: string; endedAt: string | null } | null;
  /** Scoring tablets heard from on this piste in the last minute (ruling 953). */
  tablets: number;
}

export interface LiveBoardProgress {
  completed: number;
  total: number;
}

export interface LiveBoardAccount {
  accountId: string;
  name: string;
  username: string | null;
  status: string | null;
  /** Active, and its job is scoring: the only accounts the picker offers. */
  canScore: boolean;
  lastSeenAt: string | null;
  liceIds: string[];
}

export interface LiveBoardPayload {
  rows: BoardRow[];
  progress: LiveBoardProgress;
  accounts: LiveBoardAccount[];
  /** The EVENT slug, for the public piste-kiosk href. Not the org slug. */
  eventSlug: string;
}

/**
 * A realtime `matches` UPDATE, narrowed to the fields the board patches. A raw row carries no duel
 * flag and no duel count: those stay the last poll's (race 6b-8).
 */
export interface MatchChange {
  id: string;
  redScore?: number;
  blueScore?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
  currentRound?: number;
  status?: string;
  round?: number | null;
}
