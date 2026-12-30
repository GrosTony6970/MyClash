/**
 * db.ts — Dexie (IndexedDB) schema for the scoring app offline store.
 *
 * Tables:
 *   outbox   — pending exchanges waiting to be synced to the server
 *   synced   — exchanges confirmed by the server (kept for reconciliation)
 *   rejected — exchanges the server refused, held for the operator to retry
 *   undone   — entries the undo took off the tablet, until the server was asked
 *   undoNotices — undos the tablet did not carry out, until their bout's screen said so
 */

import type { ApiFailure } from '@myclash/api-client';
import Dexie, { type Table } from 'dexie';
import type { ClockPress, PenaltyCard, roundOutcome } from '@myclash/types';
import type { SlotStamp } from '@myclash/types/lineups';

// ── Types ─────────────────────────────────────────────────────────────────────

export type ExchangeType = 'clean' | 'afterblow' | 'double' | 'no_exchange';
export type StrikerColor = 'red' | 'blue';
/**
 * Re-exported, not redeclared. This was the third independent copy of the same
 * three-member union (packages/ui and packages/rulesets held the others). The
 * pad now computes a card with the same function the server does, so it has to
 * be the same type. The local alias stays because outbox rows have used the
 * name since v3 and renaming a persisted field's type is not worth a migration.
 */
export type PenaltyCardColor = PenaltyCard;

/**
 * What kind of scored artefact an outbox row carries.
 *
 * Absent on rows written before v3, which were all exchanges — read it as
 * `?? 'exchange'` rather than assuming it is set. A referee upgrades mid-event
 * with a queue on disk.
 *
 * A `press` is a tap on a clock button (Start, Halt, Resume, End), kept and
 * sent in the order of the bout (operator rulings 2 and 11 to 14 of the
 * quick-win list). It is no hit: it takes no number of the bout's sequence, it
 * is not drawn in the bout's list, and the undo never takes it back.
 *
 * A `round` is a tap on "Start round N" or "End round" of a best-of bout (the
 * offline bout, slice 4b). It is a tap as a press is ({@link isTap}), and it
 * goes to its own two doors, not to the clock's.
 *
 * A `level` is a tap on the step of a level bout: "Extra time 60s" or "Sudden
 * death" (the offline bout, slice 5). A tap too, with its own door.
 *
 * A `protest` is one Fighter's protest of a call (the protest counter). It is
 * an entry of the bout's sheet, as a card is: it takes a number of the bout's
 * sequence, the undo takes it back, and it names no points.
 *
 * A `correction` is points the head referee adds to one side, or takes, with no hit (ruling 2054).
 * It is an entry of the sheet as a card is, and its `points` count in the score of the Match.
 *
 * A `lineup` is a change of who is on the piste for one team of a team bout ("Who starts?",
 * "Change fighter"; slice 2b). It is neither a tap nor an entry of the sheet, and it does not hold
 * its bout ({@link holdsItsBout}): refused, it holds only itself (ruling 1192).
 *
 * An `orders` row is a team bout's declared pair, both teams' Orders, or the skip ("Start without
 * orders"; slice 5). It is a `lineup` row's like: no tap, no entry of the sheet, and refused, it
 * holds only itself, Discard only (Call 17).
 */
export type OutboxKind =
  | 'exchange'
  | 'penalty'
  | 'correction'
  | 'press'
  | 'round'
  | 'level'
  | 'protest'
  | 'lineup'
  | 'orders';

/**
 * What kind of row this is. The one reader of `kind`: a caller switches on the
 * answer with no `default`, so a fifth kind is a compile error in each place.
 * Generic: a row whose kind is narrowed (`holdsItsBout`) answers that narrower kind.
 */
export const kindOf = <K extends OutboxKind>(entry: { kind?: K }): K | 'exchange' =>
  entry.kind ?? 'exchange';

/**
 * Is this row a tap on a button of the bout (a clock press, a round press, a
 * step of a level bout), and not an entry of its sheet (a hit, a card, a
 * protest)? A tap takes no number of the
 * bout's sequence, no other sequence cures it, it is in no list of the bout,
 * and the undo never takes it back. It keeps its place among the bout's rows.
 */
export function isTap(entry: { kind?: OutboxKind }): boolean {
  switch (kindOf(entry)) {
    case 'press':
    case 'round':
    case 'level':
      return true;
    case 'penalty':
    case 'correction':
    case 'exchange':
    case 'protest':
    case 'lineup':
    case 'orders':
      return false;
  }
}

/**
 * Is this row an entry of the bout's sheet (a hit, a card, a score correction, a protest)? It takes
 * a number of the bout's sequence, a fresh sequence can cure its 400, it is a
 * line of the bout's list, and the undo can take it back. Named apart from
 * `!isTap`, so a kind that is neither a tap nor an entry gets its own answer.
 */
export const isSheetEntry = (entry: { kind?: OutboxKind }): boolean => sheetKindOf(entry) !== null;

/** The kinds of the entries of a sheet. The undo voids each by its own route. */
export type SheetKind = Extract<OutboxKind, 'exchange' | 'penalty' | 'correction' | 'protest'>;

/** Which entry of the sheet a row is ({@link isSheetEntry}), or null for a row that is none. */
export function sheetKindOf(entry: { kind?: OutboxKind }): SheetKind | null {
  const kind = kindOf(entry);
  switch (kind) {
    case 'exchange':
    case 'penalty':
    case 'correction':
    case 'protest':
      return kind;
    case 'press':
    case 'round':
    case 'level':
    case 'lineup':
    case 'orders':
      return null;
  }
}

/** The kinds of the rows that hold their bout (`holdsItsBout`). */
export type HoldsBoutKind = Exclude<OutboxKind, 'lineup' | 'orders'>;

/**
 * Does this row take part in its bout's order? A held one holds the bout (the
 * bout's rows wait behind it), and the bout's held or failed rows hold it back.
 * A row that does not holds only itself: nothing of its bout waits for it, and
 * it waits for nothing of its bout.
 *
 * A type guard, generic over the row: `heldRows.find(holdsItsBout)` keeps the
 * row's own type, with its kind narrowed, so `heldRowNotice` takes only such a row.
 */
export function holdsItsBout<T extends { kind?: OutboxKind }>(
  row: T,
): row is T & { kind?: HoldsBoutKind } {
  switch (kindOf(row)) {
    case 'exchange':
    case 'penalty':
    case 'correction':
    case 'protest':
    case 'press':
    case 'round':
    case 'level':
      return true;
    case 'lineup':
    case 'orders':
      return false;
  }
}

/** Which of the two round buttons a `round` row is. */
export type RoundPress = 'advance' | 'end';

/**
 * The step of a level bout a `level` row takes: its place in the round's chain
 * (the steps taken before it, 0 for the first), and what it is. `limitMs` is
 * the phase's time limit as the tablet knew it at the tap (null: none), which
 * the clock's fold needs to give the seconds of extra time. Only `step` is
 * posted: the server works out the time by itself.
 */
export interface LevelPress {
  step: number;
  kind: 'extra_time' | 'sudden_death';
  seconds?: number;
  limitMs?: number | null;
}

/**
 * The bout a queued hit or card belongs to, in words (ruling 243): its label
 * and the two Fighters' names, as the bout screen showed them when it was
 * scored. A held row is read out to a super admin from these. They stay on the
 * tablet: the drain posts named fields only, and the heartbeat sends counts.
 */
export interface BoutNames {
  label: string;
  red: string;
  blue: string;
}

/**
 * What an End was pressed on: the score on the screen at the tap. `winner` is
 * the fighter the point cap gave the bout or the round to, when it gave it
 * (`pressedOn`): in a bout that counts down with both fighters out of points,
 * the two numbers do not name that fighter. With none, `tabletWinner` reads its
 * leader from the two numbers.
 *
 * `endReason`: the End was pressed on a bout at its doubles limit, and this is
 * what the format makes of it (`max_doubles` is a loss for both). The two
 * numbers are then the board the format leaves: 0 - 0 where it wipes it.
 */
export interface PressedOn {
  red: number;
  blue: number;
  winner?: 'red' | 'blue';
  endReason?: LimitReason;
  /** Pressed on a survivor bout: a held End's `time_not_finished` gets survivor's words. Never sent. */
  survivor?: true;
}

/**
 * The reasons a bout ends for at its doubles limit, one per outcome of the format. The venue
 * limit and a team out under survivor are none of them: they wipe no board.
 */
export type LimitReason = Exclude<
  NonNullable<ReturnType<typeof roundOutcome>['endReason']>,
  'first_to_points' | 'venue_limit' | 'team_out'
>;

/** `none`: pressed with no network; `seen`: a network answered after the tap (`press-queue.ts`). */
export type StartNetwork = 'none' | 'seen';

/**
 * What a `lineup` row says: who goes on for one team, at which number, in which turn of the team's
 * changes (`lineup-queue.ts`). `teamName` and `name` are the inbox's words and are never posted.
 * `rewrites`: the `clientUuid` of this tablet's own change of the same turn it corrects, or null.
 */
export interface LineupChange {
  teamId: string;
  teamName: string;
  turn: number;
  position: number;
  /** The member's row of the team; null for a number with no named member. */
  teamSlotId: string | null;
  name: string | null;
  rewrites: string | null;
  /** The duel of a series of duels it is for (6b); absent or null: none (relay, before 6b). */
  duel?: number | null;
}

/**
 * One team's Order in an `orders` row: place n is `places[n - 1]`. `teamName` and each place's
 * `name` are the tablet's words, never posted (`ordersBody`) and never said in the inbox.
 */
export interface OrderTeamEntry {
  teamId: string;
  teamName: string;
  places: { position: number; teamSlotId: string | null; name: string | null }[];
}

/** A pair of declared orders: both teams', and the pair it replaces ("Enter again") or null. */
export interface OrdersPair {
  teams: OrderTeamEntry[];
  replaces: string | null;
}

/** What an `orders` row says: the pair, or the skip ("Start without orders"). */
export type OrdersChange = OrdersPair | { skip: true };

/**
 * What a stored `orders` row holds: a pair, the skip, or neither (a row the store holds damaged:
 * a string, a number, null, no key). Total on any shape, where `in` throws on a primitive: the
 * ONE test of every reader of the row (closing review 2, I-1), so none of them can throw in a
 * send pass, a "Change fighter" or an "Enter again".
 */
export function ordersKindOf(orders: unknown): 'pair' | 'skip' | 'neither' {
  if (typeof orders !== 'object' || orders === null) return 'neither';
  if ('skip' in orders) return 'skip';
  return 'teams' in orders ? 'pair' : 'neither';
}

export interface OutboxEntry {
  /** Auto-incremented local PK — determines drain order. */
  id?: number;
  /**
   * Which endpoint this row drains to. Undefined on v2 rows — see
   * {@link OutboxKind}.
   */
  kind?: OutboxKind;
  /** Client-generated UUID — server uses this for idempotency. */
  clientUuid: string;
  matchId: string;
  /**
   * Shared across the hits, the cards, the score corrections and the protests on purpose.
   * Each of their four tables carries its own
   * UNIQUE(match_id, sequence), so one monotonic counter across them never
   * collides — and it is what orders the unified timeline. Each table simply
   * ends up with gaps.
   */
  sequence: number;
  /** Exchange only. */
  type?: ExchangeType;
  occurredAt: string; // ISO 8601
  firstStrikerColor?: StrikerColor;
  firstStrikeValue?: number;
  afterblowValue?: number;
  /** The targets the pressed button named (ruling 2051); absent when it named none. */
  firstStrikeTarget?: string;
  afterblowTarget?: string;
  noExchangeReason?: string;
  /** Score correction only: the points added to its side (`registrationId` or `teamId`), or taken. */
  points?: number;
  // ── Penalty only ───────────────────────────────────────────────────────────
  /** The side the card is against, or that protests: exactly one of the two (`queued-side.ts`).
   *  Neither is indexed: `teamId` took no new version of the store (call 10). */
  registrationId?: string;
  teamId?: string;
  /** Ruleset-driven penalty: the catalogue entry the referee picked. */
  rulesetEntryId?: string;
  /** Direct card, bypassing the catalogue. Needs a reason server-side. */
  directCard?: PenaltyCardColor;
  reason?: string;
  /**
   * Which corner the card is against, whose score a correction moves, or who
   * protests: the row's only way to say it in words.
   */
  cardedColor?: StrikerColor;
  /**
   * The short name of the penalty-list entry the referee tapped (ruling 246): a
   * held card's row says which card it is. Never posted, like `bout`.
   */
  cardName?: string;
  /** Absent on rows queued before ruling 243: the inbox then names no bout. */
  bout?: BoutNames;
  // ── Press only ─────────────────────────────────────────────────────────────
  /** Which clock button. `occurredAt` is the tablet's time of the tap. */
  pressAction?: ClockPress;
  /**
   * The tap on the page's own clock, which no correction of the time of day
   * moves (`performance.now()`), and the page it belongs to
   * (`performance.timeOrigin`). `press-age.ts` reads them at the send. A hit
   * and a card keep them too: each says its age to the server. Absent on a
   * hit or a card queued before 2026-10-10, whose age is by the time of day.
   */
  pressedPerf?: number;
  pressOrigin?: number;
  /**
   * Of an End: the score on the screen when it was pressed. The result screen
   * shows it until the server's own row says the bout is completed. Never
   * posted: the server derives its score from the hits.
   */
  endScore?: PressedOn;
  /** Of a Start: the copy of the rules the screen showed (`queuePress`). */
  startedUnder?: { rulesId: string };
  /** Of a Start: what the tablet learned of its network after the tap (`StartNetwork`). */
  startNetwork?: StartNetwork;
  // ── Round ──────────────────────────────────────────────────────────────────
  /** Round press only: "Start round N" or "End round". */
  roundAction?: RoundPress;
  /** Of an "End round" only: "Duel lost" (slice 6, call 11), who lost the duel; sent as `lost`. */
  lost?: 'red' | 'blue' | 'both';
  /**
   * The round this row belongs to on the tablet. Of a hit or a card: the round
   * open on the pad at the tap. Of a round press: the round an advance OPENS,
   * or the round an end ENDS (the server's `RoundPressDto.round`). Of a step of
   * a level bout: the round it was tapped in. Posted for a round press and a
   * step only: the server counts a hit in the round open when it arrives.
   * Absent on a row queued before 2026-10-11, which reads as the server's open
   * round.
   */
  round?: number;
  /** Step of a level bout only: which step of the chain. */
  level?: LevelPress;
  /** Change of fighter only (`kind: 'lineup'`). Not indexed: no new version of the store. */
  lineup?: LineupChange;
  /** Declared orders only (`kind: 'orders'`). Not indexed: no new version of the store. */
  orders?: OrdersChange;
  /**
   * Who was on at the tap, in a team bout (`stampsFor`, slice 2b call 6): a hit names both
   * corners, a card and a protest their own side. Absent with no stamp, and then never posted.
   */
  redStamp?: SlotStamp;
  blueStamp?: SlotStamp;
  stamp?: SlotStamp;
  /** Match-clock position (active ms) at record time — display metadata carried
   *  through sync so an offline exchange keeps its timeline clock label. */
  clockTimeMs?: number | null;
  /** Timestamp when this entry was created locally (ms). */
  createdAt: number;
  /** Number of failed sync attempts. */
  attempts: number;
  /** Last error message from a failed sync attempt. */
  lastError?: string;
}

export interface SyncedEntry {
  /** Server-assigned UUID (same as clientUuid after successful sync). */
  clientUuid: string;
  matchId: string;
  sequence: number;
  /** Server-assigned row ID. */
  serverId: string;
  syncedAt: number; // ms
  /**
   * The entry's tap (ISO 8601), read by a change of fighter to tell an entry since it (closing B
   * Minor 1). Not indexed: no new store version. A row of an older pad has none.
   */
  occurredAt?: string;
  /**
   * Of a hit: what `markSynced` kept of it, from the server's answer, and the page's clock when it
   * filed it. The swap cue's counters, and no other count, hold it until a read of the list of hits
   * that left after that moment has landed; then both go (`sent-rows.ts`, rulings 1292, 1294,
   * 1295). Not indexed: no new store version. A card, a protest, a hit answered as voided and a
   * row of an older pad have neither.
   */
  sent?: KeptHit;
  sentAt?: { page: number; origin: number };
}

/**
 * What `markSynced` keeps of a hit the server took: its round, and who took its points on each
 * side. Numbers only. The swap counter of Exchanges counts the hit in that round
 * (`swapExchanges`); survivor's cue counts what each side took (`survivorCueTally`, ruling 1295).
 */
export interface KeptHit {
  /** The round the server counted it in (its answer's `round_number`): never moved to a later one. */
  round: number;
  /** From the server's saved row; none from an API before the slot stamps (migration 0297). */
  took?: { red: KeptTook; blue: KeptTook };
}

/** What one side took on a kept hit: the Slot number on that side (null: none), and the points. */
export interface KeptTook {
  position: number | null;
  points: number;
}

/**
 * An exchange the server REFUSED (a 400, a 409, a 403), held rather than destroyed.
 *
 * This table is the whole reason the outbox no longer deletes on rejection: a
 * refused exchange is a hit a referee actually scored, and the only thing the
 * server's refusal proves is that this payload cannot be replayed as-is. Keeping
 * the row unblocks the in-order drain exactly as deleting it did, while leaving
 * the operator something to retry.
 */
export interface RejectedEntry extends Omit<OutboxEntry, 'id'> {
  /** Auto-incremented local PK, independent of the outbox id it came from. */
  id?: number;
  /** The server's own explanation — a 400 carries a real message (only 5xx is masked). */
  rejectedReason: string;
  /** The refusal's `code`, when it carried one: the inbox says a known one in the reader's language. */
  rejectedCode?: string;
  rejectedAt: number; // ms
  /**
   * The place the row had in the queue: a Retry puts it back there, not at the
   * end. A press has the rows of its bout waiting behind it, and a hit must not
   * land behind an End of its bout that was pressed after it. Absent on a row
   * held before 2026-10-10, which goes to the end as it always did.
   */
  outboxId?: number;
}

/**
 * An entry the undo took off the tablet (ruling 350). The server may hold it
 * all the same: the answer to its send can be lost. Kept until the server was
 * asked for it by `clientUuid` (`lib/settle-undone.ts`).
 */
export interface UndoneEntry {
  clientUuid: string;
  matchId: string;
  /** When it was taken off the tablet (ms): one nobody could ask about for a day is let go. */
  undoneAt: number;
}

/**
 * An undo the tablet wrote down and did not carry out, kept until the screen
 * of its bout has said so (rulings 364 to 366). `refused`: the server judged
 * the request and said no. `expired`: nobody could ask the server for a day.
 * `ended`: the bout was completed meanwhile, and the tablet corrects no
 * finished bout by itself.
 */
export interface UndoNotice {
  clientUuid: string;
  matchId: string;
  why: 'refused' | 'expired' | 'ended';
  /** When the settle wrote it: a notice nobody read for a day is removed (ruling 370). */
  writtenAt: number;
  /** The server's refusal, for its reason in the pad's own words. */
  refusal?: ApiFailure;
}

// ── Database ──────────────────────────────────────────────────────────────────

/**
 * A GET response held on the tablet so the pad can seed from it before the
 * network answers — and instead of the network, when there is none.
 *
 * Setup data: a Tournament's config and the penalty catalogues. The
 * service worker deliberately caches no /api/ response, and the reason is that
 * serving a stale score as the server's is worse than serving none. Serving a
 * stale BUTTON is not: the alternative is the federal default, which is
 * silently wrong on a custom ruleset and says nothing about it.
 *
 * Keyed by request path, so the same table serves whatever else needs it later
 * without inventing a second cache. The copy of a bout is not keyed by a
 * request path: its rows are `bout/<id>`, `clock/<id>`, `exchanges/<id>` and
 * `penalties/<id>`, and their rule is in `kept-bout.ts` (shown only with no
 * network, and always said).
 */
export interface CachedRead {
  /** Request path, e.g. `/api/v1/tournaments/:id/match-config`. */
  path: string;
  /** The parsed JSON body of the last successful response. */
  body: unknown;
  /** When it was fetched (ms) — what the pad shows as "last synced". */
  fetchedAt: number;
}

/**
 * The four tables of v4. v5 adds `undone` (ruling 350) and states them again,
 * for the reason v2's comment gives: a Dexie version states the WHOLE schema,
 * not a delta. No upgrade function: an empty `undone` is the right start.
 */
const V4_STORES = {
  outbox: '++id, matchId, clientUuid, createdAt',
  synced: 'clientUuid, matchId, serverId',
  rejected: '++id, matchId, clientUuid, rejectedAt',
  reads: 'path',
};
const V5_STORES = { ...V4_STORES, undone: 'clientUuid' };
/** v6 adds `undoNotices` (rulings 364 to 366), read by its bout: no upgrade function. */
const V6_STORES = { ...V5_STORES, undoNotices: 'clientUuid, matchId' };
/** The schemas after v4, in order from v5: the constructor is at its length cap. */
const LATER_STORES = [V5_STORES, V6_STORES];

export class ScoringDb extends Dexie {
  outbox!: Table<OutboxEntry, number>;
  synced!: Table<SyncedEntry, string>;
  rejected!: Table<RejectedEntry, number>;
  reads!: Table<CachedRead, string>;
  undone!: Table<UndoneEntry, string>;
  undoNotices!: Table<UndoNotice, string>;

  constructor() {
    super('myclash-staff');

    this.version(1).stores({
      // id is auto-incremented PK; index matchId for per-match queries
      outbox: '++id, matchId, clientUuid, createdAt',
      // clientUuid is PK; index matchId + serverId
      synced: 'clientUuid, matchId, serverId',
    });

    // v2 adds `rejected`. `outbox` and `synced` are re-declared unchanged
    // because a Dexie version states the WHOLE schema, not a delta — omitting
    // them here would drop them, and a referee upgrading mid-event can have
    // queued exchanges sitting in v1. Existing rows migrate untouched.
    this.version(2).stores({
      outbox: '++id, matchId, clientUuid, createdAt',
      synced: 'clientUuid, matchId, serverId',
      rejected: '++id, matchId, clientUuid, rejectedAt',
    });

    // v3 lets the outbox carry penalties as well as exchanges. Same three
    // tables, same indexes — `kind` is not indexed because nothing queries by
    // it; the drain reads rows in id order and branches per row.
    //
    // All three re-declared for the reason v2's comment gives: a Dexie version
    // states the WHOLE schema, not a delta. No upgrade function: existing rows
    // are valid v3 rows with `kind` undefined, and every reader treats that as
    // 'exchange'. Backfilling would rewrite a referee's queue mid-event to
    // change nothing.
    this.version(3).stores({
      outbox: '++id, matchId, clientUuid, createdAt',
      synced: 'clientUuid, matchId, serverId',
      rejected: '++id, matchId, clientUuid, rejectedAt',
    });

    // v4 adds `reads`, the setup-data cache. All four re-declared for the
    // reason v2's comment gives: a Dexie version states the WHOLE schema, not a
    // delta. `path` is the primary key; nothing queries by anything else, so
    // there are no secondary indexes.
    //
    // No upgrade function. An empty `reads` is the correct starting state — the
    // pad simply behaves as it did before until the first successful fetch
    // fills it.
    this.version(4).stores(V4_STORES);
    LATER_STORES.forEach((stores, at) => this.version(5 + at).stores(stores));
  }
}

/** Singleton — one DB instance per tab. */
export const db = new ScoringDb();
