/**
 * One row of `GET /matches/:id/protests` (a raw `match_protests` record): a
 * fighter disputed the referee's call. It scores nothing and carries no `#N`
 * in the Match's history.
 */
export interface MatchProtest {
  id: string;
  /** The idempotency key the pad sends; the dedupe key against its outbox. */
  client_uuid: string;
  match_id: string;
  /**
   * Who protested: the Fighter's Registration, or the team (`team_id`). Exactly one of the two is
   * set (`match_protests_one_side`, 0282). The row's side key is `registration_id ?? team_id`.
   */
  registration_id: string | null;
  team_id: string | null;
  /**
   * The pad's one counter of the Match, shared with its hits and its cards
   * (`UNIQUE(match_id, sequence)` on each table) — a tie-break only, never a number shown.
   */
  sequence: number;
  /** Null while a protest made between rounds still waits on the tablet. */
  round_number: number | null;
  clock_time_ms: number | null;
  occurred_at: string;
  voided: boolean;
  /** Queued on the tablet, not yet on the server. See `UnifiedEvent.pending`. */
  pending?: boolean;
}
