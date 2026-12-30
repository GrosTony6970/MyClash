/**
 * One row of `GET /matches/:id/score-corrections`: points the head referee added to one side of the
 * Match, or took from it (ruling 2054). It counts in the score as a card's points do, and it is no
 * hit. The answer names no account and holds no free text: the public reads it (0376).
 */
export interface MatchScoreCorrection {
  id: string;
  /** The idempotency key the pad sends; the dedupe key against its outbox. */
  client_uuid: string;
  match_id: string;
  /** Exactly one of the two is set: the row's side key is `registration_id ?? team_id`. */
  registration_id: string | null;
  team_id: string | null;
  /** From -100 to 100, never 0. */
  points: number;
  /** The pad's one counter of the Match, shared with its hits and cards: a tie-break only. */
  sequence: number;
  /** The round it counts in. Null while one made on the tablet knows no round yet. */
  round_number: number | null;
  clock_time_ms: number | null;
  occurred_at: string;
  /** The server's time of the row. Absent from a row the pad built. */
  recorded_at?: string;
  voided: boolean;
  /** Queued on the tablet, not yet on the server. See `UnifiedEvent.pending`. */
  pending?: boolean;
}
