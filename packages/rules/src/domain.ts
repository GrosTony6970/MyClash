/**
 * The bout shapes the competition core reasons about.
 *
 * These are the MINIMAL forms — enough to derive a result, and no more. The full
 * row shapes, with their database columns and their optional display fields,
 * stay in `@myclash/types`. Keeping the minimal ones here is what lets a test
 * call any rule with a plain object literal instead of a fixture.
 *
 * They lived in `@myclash/rulesets/src/types.ts`, which meant the arithmetic
 * that reads them had to live beside zod. It does not need zod.
 */

export type ExchangeType = 'clean' | 'afterblow' | 'double' | 'no_exchange';
export type StrikerColor = 'red' | 'blue' | null;

/** `phases.type` — the four values the DB CHECK constraint allows. */
export type PhaseType = 'pool' | 'single_elim' | 'double_elim' | 'swiss';

export interface Exchange {
  id: string;
  clientUuid: string;
  matchId: string;
  sequence: number;
  type: ExchangeType;
  occurredAt: string;
  firstStrikerColor: StrikerColor;
  /**
   * The target's value, as the referee pressed it. `1 | 2` was a lie: the DTO
   * accepts 1..10 (`MAX_AUTHORED_TARGET_VALUE`), the column is a plain INTEGER
   * with no CHECK, and the pad has typed these as `number` all along. The
   * arithmetic that reads them never cared — it sums whatever it is given.
   *
   * The same wrong assumption is ALSO in SQL, and there it is a live defect
   * rather than a type lie: `fighter_exchange_stats` buckets values 1, 2 and 3
   * by hand (migration 0136), so a 4-point target is invisible in every stats
   * column today. Fixing that needs a migration and is not this change.
   */
  firstStrikeValue: number | null;
  afterblowValue: number | null;
  noExchangeReason: string | null;
  voided: boolean;
  /**
   * The Slot number each team side had on the piste when the Exchange was entered (the stamp of
   * a named team's hit). Absent or null: no number, as on an individual bout or an old tablet.
   * Survivor counts the points a side took on its number (`pointsTaken`).
   */
  redPosition?: number | null;
  bluePosition?: number | null;
}

export interface Match {
  id: string;
  redSideId: string;
  blueSideId: string;
  rulesetCode: string;
  rulesetVersion: string;
  status: 'scheduled' | 'running' | 'paused' | 'completed' | 'voided';
  phaseType?: PhaseType;
  matchNumberLabel?: string | null;
  /** Each team's size, on a team bout; absent on an individual one. Survivor reads both. */
  redTeamSize?: number | null;
  blueTeamSize?: number | null;
}

/**
 * The points one team side took under survivor, per Slot number, and with no number (slice 3
 * plan, calls 19 and 20). `byNumber` holds only the numbers that took a point.
 */
export interface SurvivorSide<Size extends number | null = number> {
  size: Size;
  byNumber: Record<number, number>;
  unnumbered: number;
}

/**
 * A finished bout, as the standings maths reads it: who fought, who won, and
 * what happened in it.
 *
 * Every ruleset used to reach these two extra fields through a cast --
 * `(match as Match & { exchanges?: Exchange[]; winnerRegistrationId?: string })`
 * -- because `Match` carries neither, and the API then built a `Match` it did
 * not have by casting a PostgREST row through `as unknown as`. Naming the shape
 * that was actually being passed removes both.
 *
 * There is no `status`: a caller passes COMPLETED bouts. Every implementation
 * used to filter for that itself, and the API's only caller had already
 * filtered, so the field existed to be re-checked and never to be false.
 *
 * ── A disagreement this type used to carry ─────────────────────────────────
 * TF_v1 and Generic_PointsCap read `winnerSideId` to count a win, while
 * the formula ruleset called the bout by a score it RE-DERIVED from `exchanges`
 * — so the two disagreed about every bout awarded against the points. This
 * paragraph used to say that was real and unfixed. It is fixed: every scorer
 * reads the bout's own result through `boutOutcomes`, and the stored scores are
 * on the type so none of them has to reconstruct one.
 *
 * The two score pairs here are NOT interchangeable, which is why both exist.
 * `redScore`/`blueScore` are what the board finished on — penalties applied, the
 * doubles ceiling's zeroing applied, a forfeit's policy applied. Anything summed
 * from `exchanges` sees none of that and answers a different question: how many
 * hits were landed.
 */
export interface ScoredMatch {
  id: string;
  redSideId: string;
  blueSideId: string;
  winnerSideId: string | null;
  /**
   * `matches.end_reason` — 'max_doubles' means BOTH fighters LOST.
   *
   * Needed here because neither of the two fields above can express it: a
   * double loss has no winner AND no points, so a scorer reading either one
   * calls it a draw. The other max-doubles reasons carry their own outcome
   * (`max_doubles_draw` is a real draw, `max_doubles_result_stands` names a
   * winner) and need no special case.
   */
  endReason: string | null;
  /**
   * The bout's STORED scores — what the board finished on, penalties and the
   * ceiling's zeroing included. Distinct from anything re-derived from
   * `exchanges` below, which sees none of that.
   */
  redScore: number | null;
  blueScore: number | null;
  exchanges: Exchange[];
}

/**
 * What each side gained on one live Exchange, priced as the board counts it: the scorer's own
 * per-hit gain, after any reprice its ruleset made first (Generic counts every hit as a clean hit,
 * in points). "Who scored" sums these (slice 4 plan, call 14).
 */
export interface PricedExchange {
  id: string;
  red: number;
  blue: number;
}

export interface MatchScore {
  redScore: number;
  blueScore: number;
  /** Derived aggregates for display */
  redWins: number;
  blueWins: number;
  redTargetPoints: number;
  blueTargetPoints: number;
  redTimesHit: number;
  blueTimesHit: number;
  doubles: number;
  /**
   * Venues each side won: its non-voided clean hits with a striker. Counted in
   * every mode — in points mode they are just the clean hits — and read only by
   * a round that ends on a number of venues (`roundOutcome`). Counted from the
   * exchange TYPE, never from a score delta: an afterblow wins nobody a venue.
   */
  redVenuesWon: number;
  blueVenuesWon: number;
  /**
   * How far under zero a side went, in a bout that counts down
   * (`reverse_zero_loses`) and nowhere else. The board stops at zero; when
   * both sides are at zero these two say who is less far below (`capLeader`).
   * Derived at each count like the score: never stored on the bout.
   */
  redBelowZero?: number;
  blueBelowZero?: number;
  /**
   * The points each team took, on a bout fought under survivor (`survivorInForce`) and nowhere
   * else: every other score stays the object it was (slice 3 plan, call 19). Derived at each count
   * like the score: never stored on the bout.
   */
  survivor?: { red: SurvivorSide; blue: SurvivorSide };
  /**
   * Each live Exchange, in order, with what each side gained on it: on a team bout only (both team
   * sizes given), so an individual bout's score stays the object it was. Never stored.
   */
  priced?: PricedExchange[];
}
