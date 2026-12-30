// apps/api/src/modules/staff/live-board-payload.ts
//
// The shape `GET /events/:eventId/live-board` returns. Split from live-board.ts
// (which owns the raw DB rows and the assembly) so the wire contract reads on
// its own — apps/web-admin mirrors this file by hand, and diffing the two is a
// review step on every change here.

import type { ListBoard } from '@myclash/types/screen-board';

/** One officiating referee as the board renders them. */
export interface BoardReferee {
  name: string;
  roleLabel: string | null;
  /**
   * A design ColorToken ('slate', 'amber', …) from `referee_skills.color` —
   * NOT a hex value. Map it through the app's token→class table; never
   * interpolate it into a style attribute.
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
  /** Raw `matches.status`; the FE words it with `statusLabel('match', …)` of @myclash/ui. */
  status: string;
  round: number | null;
  /** The bout's code (`LSW-P4-M01`), never its stored label (`L1-PD-M01`). */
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
  /** Always `others.length`; kept because the phone card renders the count alone. */
  otherCount: number;
  others: BoardScorerPeer[];
}

export interface BoardHealth {
  outboxDepth: number;
  oldestPendingAgeSec: number;
  rejectedCount: number;
  /**
   * Signed ms the tablet clock is AHEAD of the server at its last heartbeat.
   * `null` = never measured (an older bundle, or no heartbeat yet) — which is
   * NOT the same as zero, and must not render as a healthy clock.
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
  /**
   * The bout's code (`LSW-P4-M01`), never its stored label. `nextUp.label` and
   * `lastCompleted.label` carry the same.
   */
  label: string;
  scheduledAt: string | null;
}

export interface BoardRow {
  lice: {
    id: string;
    name: string;
    sortOrder: number;
    locationLabel: string | null;
    /** From `lices.color_hex`. */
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
  /** Always `queue[0] ?? null`; kept because the realtime merge patches it. */
  nextUp: { matchId: string; label: string } | null;
  queue: BoardQueueEntry[];
  lastCompleted: { matchId: string; label: string; endedAt: string | null } | null;
  /**
   * Scoring tablets heard from on this piste in the last minute (ruling 953).
   * Two or more: two tablets score it, and the board says so.
   */
  tablets: number;
}

/** Event-wide bout progress for the summary strip. */
export interface LiveBoardProgress {
  completed: number;
  total: number;
}

/**
 * Every staff account on the event with the pistes it covers.
 *
 * Shipped with the board because `GET /events/:id/staff-accounts` requires the
 * `editor` role while the board requires only `scorekeeper` — a scorekeeper
 * reassigning a piste could not otherwise list the candidates. Costs nothing:
 * the accounts and assignments are already fetched to build the rows.
 */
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
  /**
   * The EVENT slug (not the org's). The board is addressed by event UUID, but
   * the public piste-kiosk link it offers is `/e/{eventSlug}/lice/…` — and the
   * slug is on the event row the authorization check already loaded, so
   * shipping it here saves the client a round trip for one href.
   */
  eventSlug: string;
}
