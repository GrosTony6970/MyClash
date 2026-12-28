/**
 * match-events.ts — the wire shapes for a match's scoring events, shared by
 * every surface that renders them: the referee scoring pad, the TV / external
 * display, and the public match page.
 *
 * Lives in `types/` rather than beside the hook that fetches them, so
 * `utils/exchange-timeline.ts` can consume these without `utils/` depending on
 * `hooks/` — that inversion would become a real cycle the moment a hook wants
 * `UnifiedEvent` back.
 *
 * It is a leaf WITHIN packages/ui: the imports below cross a package boundary
 * to `@myclash/types` and are type-only, so they cannot participate in a
 * cycle here. Keep it that way — an import from `hooks/` or `components/` in
 * this file is the thing the layout exists to prevent.
 *
 * These mirror what the API actually returns:
 *   - `GET /matches/:id/exchanges` → the raw `exchanges` row PLUS the camelCase
 *     aliases the timeline reads (`occurredAt`, `clockTimeMs`, `scoringSide`,
 *     `scoreDelta`, `defenderDelta`). Afterblow deltas are already netted
 *     server-side, so clients render them verbatim.
 *   - `GET /matches/:id/penalties` → raw `match_penalties` columns (snake_case).
 *   - `GET /matches/:id/protests` → raw `match_protests` columns (snake_case).
 *
 * Note the deliberate spelling split: exchange rows carry camelCase
 * `occurredAt` (an API-added alias), penalty rows carry raw `occurred_at`.
 */
import type {
  MatchFormatConfig,
  PenaltyCard,
  PhaseType,
  TournamentScoringConfig,
} from '@myclash/types';
import type {
  BoutTeamAnswer,
  DeclaredOrdersAnswer,
  OnPisteAnswer,
  OnPisteRow,
} from '@myclash/types/lineups';
import type { MatchWeapons } from '@myclash/types/seat-weapons';
import type { PresentedBout } from './presented-bout';

export type MatchStatus = 'scheduled' | 'running' | 'paused' | 'completed' | 'voided';

export type ExchangeType = 'clean' | 'afterblow' | 'double' | 'no_exchange';

/**
 * Re-exported, not redeclared. This union had three independent definitions —
 * here, in @myclash/rulesets and (as `PenaltyCardColor`) in the pad's Dexie
 * schema. Three copies of a three-member union is three chances for them to
 * stop agreeing, and the pad now computes cards with the same function the
 * server does, so they have to be the same type.
 */
export type { PenaltyCard };

/** One row of `GET /matches/:id/exchanges`. */
export interface ExchangeRow {
  id: string;
  sequence: number;
  type: ExchangeType;
  voided: boolean;
  /**
   * The client-generated UUID the server keys idempotency on.
   *
   * `listExchanges` does `select('*')` and spreads the raw row, so this has
   * always been on the wire and the client simply never declared it. It is the
   * dedupe key for a surface that merges its own outbox into this list: between
   * a successful POST and `markSynced` committing, a row is on the server AND
   * still queued locally, and counting it twice is a visible wrong number.
   */
  client_uuid?: string | null;
  /**
   * Queued on the tablet, not yet on the server. Never set by the API — only
   * by the referee pad when it merges its outbox in. See `UnifiedEvent.pending`.
   */
  pending?: boolean;
  /**
   * When the exchange was recorded (client clock, forwarded by the API).
   * REQUIRED: `orderedWithNumbers` sorts on it, so a surface that builds its
   * own rows (e.g. from a realtime payload) must supply it or the newest touch
   * silently sorts to #1. Keeping it non-optional is what makes tsc say so.
   */
  occurredAt: string;
  /** Match-clock position (accumulated active ms) when recorded — drives
   *  the timeline's match-clock time. Null for legacy rows. */
  clockTimeMs?: number | null;
  /** Registration id of the fighter who scored, if applicable. */
  scoringRegistrationId?: string | null;
  /** Side of the scoring fighter — derived BE-side. */
  scoringSide?: 'red' | 'blue' | null;
  /** Numeric score delta for this exchange (positive for the scorer). */
  scoreDelta?: number | null;
  /** Defender delta (only for afterblow_full mode). */
  defenderDelta?: number | null;
  /**
   * Which best-of round this exchange belongs to (1 for a single-round match).
   * Raw column — the API passes it through unaliased with the rest of the row.
   *
   * Load-bearing for anything that must agree with `matches.red_score`, which
   * in a best-of match holds the OPEN round's score only: the server filters on
   * `(round_number ?? 1) === current_round` before scoring, so a client that
   * sums every round disagrees with the numeral on screen.
   */
  round_number?: number | null;
  /** Raw column — the operator's note on a `no_exchange` row. Snake_case
   *  because the API passes the row through without aliasing this one. */
  no_exchange_reason?: string | null;
  /**
   * Raw columns: the buttons as pressed, never netted, and the Slot number each team side
   * had on the piste (0297; null with no stamp). The API passes them through with the rest of
   * the row; the pad puts them on a queued row (`pendingRowsForMatch`). Survivor's tally on the
   * pad prices them with the server's pricer and counts them on the numbers (`pad-tally.ts`).
   */
  first_striker_color?: 'red' | 'blue' | null;
  first_strike_value?: number | null;
  afterblow_value?: number | null;
  red_position?: number | null;
  blue_position?: number | null;
  /**
   * Raw columns (`listExchanges` spreads the row, `select('*')`), read by the TV's team lines
   * (slice 4, calls 23, 17 and 24): what each side gained, priced when the row was written by the
   * server's one pricer; the member each team had on (0297; null with no stamp); the row this one
   * corrects (0019); and the server's time of the row. Optional: absent from a row the pad built.
   * `corrected_exchange_id` is read by the public page of a bout too (ruling 1970), so its live
   * channel carries it.
   */
  red_score_delta?: number;
  blue_score_delta?: number;
  red_team_slot_id?: string | null;
  blue_team_slot_id?: string | null;
  corrected_exchange_id?: string | null;
  recorded_at?: string;
}

/**
 * One clock transition from `GET /matches/:id/clock` — the `match_events` rows
 * the clock state is folded from, which the endpoint returns alongside the
 * computed state. Start/halt/resume/end/reopen/reset_clock/adjust_time, and
 * `level_resolution`: a step of a level bout, with the time its extra time gives.
 *
 * Replaying them is the only way to know WHERE in match time the clock was
 * stopped: the computed `activeMs` is a total and keeps no history.
 */
export interface ClockEvent {
  type: string;
  occurredAt: string;
  reason?: string | null;
  /** Signed correction applied by an `adjust_time` event, or by a step of extra time. */
  adjustmentMs?: number | null;
  /**
   * True on the `reset_clock` that puts a new round of a best-of bout to zero; absent on the
   * referee's Reset (the `round_advance` row itself is not sent). The TV's swap answers start the
   * open round here (slice 4, call 24). An API that sends the bout's teams (`DisplayMatch.redTeam`)
   * always sends this mark (both slice 4b); the TV asks no answer of an older one, which sends no
   * teams. Optional on the wire all the same.
   */
  opensRound?: boolean;
}

/** One row of `GET /matches/:id/penalties` (a raw `match_penalties` record). */
export interface Penalty {
  id: string;
  /**
   * The client-generated UUID the server keys idempotency on — NOT `id`.
   *
   * `match_penalties` has both: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
   * and `client_uuid UUID NOT NULL UNIQUE` (migration 0016). They are never
   * equal. `listMatchPenalties` does `select('*')`, so this has always been on
   * the wire and the client simply never declared it.
   *
   * Load-bearing, exactly as it is on `ExchangeRow`: it is the dedupe key for a
   * surface that merges its own outbox into this list. The pad keyed that
   * dedupe on `id` instead, which cannot match an outbox row's `clientUuid`, so
   * a card in the window between a successful POST and `markSynced` committing
   * was rendered twice.
   */
  client_uuid?: string | null;
  sequence: number;
  /**
   * The card's side: its Fighter's Registration, or its team (`team_id`). Exactly one of the two is
   * set (`match_penalties_one_side`, 0282). The row's side key is `registration_id ?? team_id`.
   */
  registration_id: string | null;
  team_id: string | null;
  card: PenaltyCard;
  source: 'ruleset' | 'direct';
  short_name: string | null;
  reason: string | null;
  score_delta: number;
  /**
   * Which best-of round this card was given in (1 for a single-round match).
   * Raw column, like the exchange's — `listMatchPenalties` does `select('*')`.
   *
   * Load-bearing for the same reason: `matches.red_score` holds the OPEN
   * round's score, and since migration 0191 the server adds only that round's
   * cards to it. A client that sums every round's penalties disagrees with the
   * numeral on screen.
   */
  round_number?: number | null;
  causes_match_forfeit: boolean;
  voided: boolean;
  /** ISO timestamp the penalty was applied. */
  occurred_at?: string;
  /**
   * The server's time of the row (raw column, NOT NULL): the TV's swap answers place a card on
   * either side of a clock reset by it (slice 4, call 24). Absent from a row the pad built.
   */
  recorded_at?: string;
  /** Match-clock position (accumulated active ms) when recorded — drives
   *  the timeline's match-clock time. Null for legacy rows. */
  clock_time_ms?: number | null;
  /**
   * Which rule group this penalty came from. Raw column, already on the wire —
   * `listMatchPenalties` does `select('*')` — and needed to count a fighter's
   * prior offences in the same group, which is what decides whether the next
   * one escalates to a heavier card.
   */
  group_number?: number | null;
  /**
   * Queued on the tablet, not yet on the server. Never set by the API — only
   * by the referee pad when it merges its outbox in. See `UnifiedEvent.pending`.
   */
  pending?: boolean;
}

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

/**
 * The scoreboard payload, as `GET /matches/:id/display` returns it, and the
 * clock snapshot beside it.
 *
 * Here rather than in `useLiveMatch` because these are WIRE shapes, not hook
 * state — the same reason the exchange and penalty rows already live in this
 * module. `useLiveMatch` re-exports both, so the package's long-standing public
 * surface is unchanged.
 */
export interface DisplayMatch extends PresentedBout {
  id: string;
  status: MatchStatus;
  /**
   * The bout belongs to a draft Event or an unpublished Tournament, and this
   * caller may see it (a club member, the Event's staff). The public live
   * channel never carries its rows, so the scoreboard polls it (ruling 92).
   */
  hiddenFromPublic?: boolean;
  /**
   * `phases.type` for this match. Selects which `timeLimitsSeconds` entry the
   * clock counts against — without it a pool bout is billed at the bracket
   * limit, which is what the projector did for every match until now. Optional
   * because a payload predating the projection resolves to the bracket limit,
   * the same default the engine uses for an unknown phase.
   */
  phaseType?: PhaseType | null;
  matchNumberLabel: string | null;
  /** Round code computed server-side: e.g. `LSW-QF-M1`, `RAP-P2-M5`. */
  roundCode?: string | null;
  redScore: number;
  blueScore: number;
  /** Each side's key (`sideKey`): its Registration id or its team id; null while not known. */
  redSideId: string | null;
  blueSideId: string | null;
  /** The winner's side key; null for no winner (a double loss, a tie, not decided yet). */
  winnerSideId: string | null;
  /** The Fighter's or the team's name; null while the side is not known. */
  redFighterName: string | null;
  blueFighterName: string | null;
  /** A team side's colour name (`TOURNAMENT_COLORS`) for its chip; null on a Fighter's side. */
  redColour: string | null;
  blueColour: string | null;
  /** A team side's logo, shown where a Fighter's photo is; null on a Fighter's side. */
  redLogoUrl: string | null;
  blueLogoUrl: string | null;
  /**
   * Who is on the piste for a team side (slice 2a, call 16): null on a Fighter's side and for a
   * team with no line-up yet; 'unknown' when the line-ups could not be read. `useLiveMatch` never
   * hands 'unknown' on (`keepOnPiste`). Absent from an API of before 2a.
   */
  redOnPiste?: OnPisteAnswer;
  blueOnPiste?: OnPisteAnswer;
  /**
   * A team side's size and named members, as the bout's summary carries them (slice 4, call 27):
   * null on a Fighter's side and for a team that cannot be sent; 'unknown' when the rosters could
   * not be read. Absent from an API of before slice 4: not known (deploy skew).
   */
  redTeam?: BoutTeamAnswer;
  blueTeam?: BoutTeamAnswer;
  /**
   * The bout's live line-up rows: who is next (`proposedFresh`) and since when each Fighter is on
   * (`onPisteRow`). Null on a bout of no team; 'unknown' when they could not be read. Absent from
   * an API of before slice 4: not known (deploy skew).
   */
  lineups?: OnPisteRow[] | 'unknown' | null;
  /** The declared pair (slice 5): as the summary carries it. Absent from an older API: not known. */
  orders?: DeclaredOrdersAnswer;
  /** Fighter photos for the scoreboard avatar — resolved server-side from
   *  the global identity (global_persons.photo_url). Null when the fighter
   *  has no photo or isn't linked to a global person. */
  redFighterPhotoUrl?: string | null;
  blueFighterPhotoUrl?: string | null;
  startedAt: string | null;
  endedAt: string | null;
  /** Why it ended: 'first_to_points' | 'time_limit' | 'max_doubles' | 'venue_limit' | 'team_out'.
   *  'max_doubles' = double-cap reached → DOUBLE LOSS (both scores 0, no
   *  winner). Null on manual clock-end / forfeit / legacy rows. */
  endReason?: string | null;
  lice?: { name?: string } | null;
  event?: { name?: string } | null;
  tournament?: { name?: string; weapon?: string } | null;
  scoringConfig?: TournamentScoringConfig | null;
  /**
   * The Tournament's weapon per number (slice 7c, a label only): entry N is number N's. Absent: no
   * label, or an API of before 7c. Read only through `@myclash/types/seat-weapons`.
   */
  seatWeapons?: (string | null)[];
  /**
   * The bout's own weapons (the Armoury, 0325): each side's list by number, in place of
   * `seatWeapons` for this bout. Absent: none, or no Armoury. 'unknown': the server could not read
   * them; the TV keeps nothing between two reads, so it shows no Match weapon then (the seat list,
   * empty beside an Armoury). Read only through `sideWeaponsOf` (`@myclash/types/seat-weapons`).
   */
  matchWeapons?: MatchWeapons | 'unknown';
  matchFormat?: MatchFormatConfig | null;
  // Best-of-N round state. `bestOf` is the EFFECTIVE number for this match's
  // phase, resolved server-side (a series of duels: its count). The round UI
  // shows on the bout's plan (`tvPlanOf`): a best-of above 1, or any series of
  // duels, even of one.
  bestOf?: number;
  currentRound?: number;
  redRoundWins?: number;
  blueRoundWins?: number;
  awaitingRoundAdvance?: boolean;
  /** The closed rounds, as `rounds_json` holds them: a series of duels' list. Absent: an older API. */
  roundsJson?: unknown[] | null;
  sideOrder?: 'red_left' | 'blue_left';
  poolName?: string | null;
  /** Round token naming this match's phase — `SF`, `R16`, `PI`, `GF`, `LB2`,
   *  `S3` for Swiss. Null for pool matches (which carry poolName instead).
   *  Expand with `roundTokenLabel()` from `@myclash/types`; never render the
   *  raw token at an audience. Drives the TV header context line. */
  roundToken?: string | null;
  fightIndex?: number | null;
  totalFightsInPool?: number | null;
  redClub?: { name: string; logoUrl: string | null } | null;
  blueClub?: { name: string; logoUrl: string | null } | null;
  /** External-display redesign: next match on this lice (for the
   *  corner NEXT tile, and what a TV screen is told when its bout is
   *  over). Public surfaces can rely on this without a second
   *  authenticated fetch. */
  nextMatchId?: string | null;
  nextMatch?: {
    id: string;
    matchNumberLabel: string | null;
    roundCode: string | null;
    redFighterName: string | null;
    blueFighterName: string | null;
    redColour: string | null;
    blueColour: string | null;
  } | null;
}

export interface ClockSnapshot {
  status: 'idle' | 'running' | 'halted' | 'ended';
  activeMs: number;
  runningFrom: string | null;
  /**
   * The transitions `activeMs` was folded from. The endpoint has always
   * returned these; this type simply dropped them. The bout-flow chart replays
   * them to position its stoppage markers — `activeMs` alone cannot say WHERE
   * the clock stopped, only how much ran in total.
   */
  events?: ClockEvent[];
}
