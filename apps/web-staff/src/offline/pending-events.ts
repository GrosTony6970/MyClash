/**
 * Queued outbox rows, in the shape the shared timeline already renders.
 *
 * WHY. Every scoring surface on the pad reads through the server, and the
 * service worker resolves a synthetic 503 offline rather than falling back to a
 * cache — so `useExchanges` errors and keeps its last list frozen. Score three
 * hits in a dead hall and the timeline, the exchange count and the double count
 * all stand still. Nothing is lost, the outbox is durable, but the referee gets
 * no confirmation that the tablet heard them.
 *
 * `getPendingForMatch` has answered this since the outbox was written and has
 * never had a caller. This maps its rows onto `ExchangeRow` / `Penalty` so
 * `buildUnifiedTimeline` can merge them with the server's, numbered in one
 * sequence, which is the invariant that module exists to hold.
 *
 * SEED, DON'T RESOLVE. No SCORING ruleset is resolved here and
 * `@myclash/rulesets` is not reachable from this app. The arithmetic is
 * `exchangeDeltas` for a hit and, via `./price-queued-cards`, the
 * penalty catalogue's own per-card columns for a card — both on the allowlist in
 * `ARCHITECTURE.md` §7.3, both the server's own functions, and neither of them
 * the engine.
 *
 * Pure: no Dexie, no React, no I/O. The caller supplies the rows.
 */
import {
  exchangeDeltas,
  type PenaltyCard,
  type ScoringUnit,
  type TournamentScoringConfig,
} from '@myclash/types';
import {
  isRowOfSide,
  liveProtestsOf,
  type ExchangeRow,
  type MatchProtest,
  type Penalty,
} from '@myclash/ui';
import { isSheetEntry, kindOf, type OutboxEntry } from './db';
import { clockOnWire } from './clock-on-wire';
import {
  createCardPricer,
  queuedCardOf,
  type PricedCard,
  type QueuedCardPricing,
} from './price-queued-cards';
import { roundOfQueuedRow } from './queued-context';

/**
 * Deltas an exchange contributes, priced by the server's own pricer
 * (`exchangeDeltas`) on the pad's reading of the config and the bout's unit.
 *
 * The raw button values are what was queued — the server nets them under the
 * tournament's mode at read, which is precisely why offline scoring works on a
 * ruleset the pad never resolved. Pricing them the same way here is what makes
 * the provisional row agree with what will land: in a venues bout a clean hit
 * is 1 whatever button a stale pad showed, and an afterblow wins nothing.
 */
function localDeltas(
  entry: OutboxEntry,
  config: TournamentScoringConfig,
  scoringUnit: ScoringUnit,
): { scoreDelta: number | null; defenderDelta: number | null } {
  // A double and a no-exchange score for nobody. `exchangeDeltaLabel` already
  // renders a null delta as no delta.
  if (entry.type !== 'clean' && entry.type !== 'afterblow') {
    return { scoreDelta: null, defenderDelta: null };
  }
  const striker = entry.firstStrikerColor ?? null;
  const d = exchangeDeltas(
    {
      type: entry.type,
      firstStrikerColor: striker,
      firstStrikeValue: entry.firstStrikeValue ?? null,
      afterblowValue: entry.afterblowValue ?? null,
    },
    config.afterblowMode,
    scoringUnit,
  );
  const [own, other] = striker === 'blue' ? [d.blue, d.red] : [d.red, d.blue];
  // A clean hit gives the other side no delta at all, not a zero one.
  return { scoreDelta: own, defenderDelta: entry.type === 'clean' ? null : other };
}

/**
 * One queued card as a timeline row.
 *
 * `priced` is null when the pad could not honestly say what the card is worth —
 * see `createCardPricer`. The row still renders, because a referee needs to see
 * that the tablet heard them, but it falls back to the yellow-shaped
 * placeholder this row carried before pricing existed: a shape, not a claim.
 */
function pendingPenaltyRow(entry: OutboxEntry, priced: PricedCard | null): Penalty {
  return {
    id: entry.clientUuid,
    // The outbox key, so the dedupe recognises this row once the server has it —
    // and so a merged timeline keys React on one value across the hand-over.
    client_uuid: entry.clientUuid,
    sequence: entry.sequence,
    // Its one side field: the other is null, never '' (call 10).
    registration_id: entry.registrationId ?? null,
    team_id: entry.teamId ?? null,
    // The card this side will ACTUALLY get, counting the offences it already
    // has in the same rule group.
    card: priced?.card ?? entry.directCard ?? 'yellow',
    source: priced?.source ?? (entry.directCard ? 'direct' : 'ruleset'),
    group_number: priced?.groupNumber ?? null,
    short_name: entry.reason ?? null,
    reason: entry.reason ?? null,
    score_delta: priced?.scoreDelta ?? 0,
    // Stays false even for a black card. The server decides forfeit from the
    // ruleset's first/second black-card SCOPE settings, which are not on the
    // wire the pad reads, and a bout-ending claim is not something to guess at.
    // A queued black card shows its colour and its points, and says nothing
    // about ending the fight.
    causes_match_forfeit: false,
    voided: false,
    occurred_at: entry.occurredAt,
    clock_time_ms: clockOnWire(entry),
    pending: true,
  };
}

/**
 * Queued rows for one match, as timeline rows, with anything the server already
 * knows about filtered out.
 *
 * THE DEDUPE IS NOT OPTIONAL. Between a successful POST and `markSynced`
 * committing, a row is on the server AND still in the outbox. Rendering both
 * shows the referee one hit twice and can make the double count read 2/4 when
 * it is 1/4 — a rule they act on. `client_uuid` is the server's own idempotency
 * key, so it is the one field that identifies the same hit on both sides.
 *
 * BOTH SIDES READ `client_uuid`, AND THE PENALTY SIDE USED TO READ `id`.
 * `match_penalties` carries both columns — `id` is `gen_random_uuid()`,
 * `client_uuid` is what the pad sent (migration 0016) — so they are never equal
 * and the card dedupe never once matched. It was invisible while a queued card
 * claimed no points: the cost was a duplicated timeline row for one drain-loop
 * tick. It stops being invisible the moment a card carries points, because the
 * same tick then double-counts the score.
 */
export function pendingRowsForMatch(args: {
  entries: readonly OutboxEntry[];
  config: TournamentScoringConfig;
  /** The bout's scoring unit (its `matchFormat`): a venues bout prices a clean hit at 1. */
  scoringUnit: ScoringUnit;
  serverExchanges: readonly ExchangeRow[];
  serverPenalties: readonly Penalty[];
  serverProtests: readonly MatchProtest[];
  /**
   * What the pad knows about the penalty catalogue. Omit it and every queued
   * card comes back unpriced, which is what this module did before it could
   * price one at all.
   */
  pricing?: Omit<QueuedCardPricing, 'duelCards'>;
  /** Duels (ruling 1244): a team's card counts for its Fighter. Absent: per side. Its one door. */
  duelCards?: QueuedCardPricing['duelCards'];
}): {
  exchanges: ExchangeRow[];
  penalties: Penalty[];
  /** Queued protests: rows of the history, of no score. */
  protests: MatchProtest[];
  /**
   * `client_uuid` of every queued card the pad could not price — the ids, not a
   * count, because a caller showing a caption under ONE fighter's numeral has
   * to know which rows are theirs. A match-wide total cannot be split back up.
   */
  unpricedCardUuids: string[];
  /** On a series of duels, the Fighter's key each queued team card was priced under, by its id. */
  cardKeys: Record<string, string>;
} {
  const { entries, config, serverExchanges, serverPenalties, serverProtests } = args;
  const known = new Set<string>();
  for (const e of serverExchanges) if (e.client_uuid) known.add(e.client_uuid);
  for (const p of serverPenalties) if (p.client_uuid) known.add(p.client_uuid);
  for (const p of serverProtests) known.add(p.client_uuid);

  // Built once per pass and driven in order: pricing a card is a fold over the
  // fighter's prior offences, not a lookup. Created even with no pricing input
  // so the refusal path is the same code either way.
  const pricing = { ruleset: null, priors: null, ...args.pricing, duelCards: args.duelCards };
  const pricer = createCardPricer(pricing);

  const exchanges: ExchangeRow[] = [];
  const penalties: Penalty[] = [];
  const protests: MatchProtest[] = [];
  const unpricedCardUuids: string[] = [];
  // The round the newest queued "Start round" before a row opens (0: none).
  let opened = 0;

  for (const entry of entries) {
    // Ahead of the pricer on purpose. A card in the window between a successful
    // POST and `markSynced` is in this queue AND in the priors the pricer was
    // built from; folding it in again would invent an occurrence and escalate
    // the next card in its group.
    if (known.has(entry.clientUuid)) continue;

    // A press of the clock or of a round button is no line of the bout's list,
    // and adds to no score. A queued "Start round N" says which round the rows
    // behind it are of.
    if (!isSheetEntry(entry)) {
      if (entry.roundAction === 'advance') opened = Math.max(opened, entry.round ?? 0);
      continue;
    }
    const round = roundOfQueuedRow(entry, opened);
    // A protest is a line of the history and no hit: it falls through to none of the rows below.
    if (kindOf(entry) === 'protest') {
      protests.push(pendingProtestRow(entry, round));
      continue;
    }
    if (kindOf(entry) === 'penalty') {
      const priced = pricer.price(queuedCardOf(entry, round));
      if (!priced) unpricedCardUuids.push(entry.clientUuid);
      penalties.push({ ...pendingPenaltyRow(entry, priced), round_number: round });
      continue;
    }

    const { scoreDelta, defenderDelta } = localDeltas(entry, config, args.scoringUnit);
    exchanges.push({
      // The clientUuid IS the id the server will give this row, so the React
      // key does not jump when it drains.
      id: entry.clientUuid,
      client_uuid: entry.clientUuid,
      sequence: entry.sequence,
      type: entry.type ?? 'clean',
      voided: false,
      // REQUIRED by `orderedWithNumbers`: without it the newest touch sorts
      // to #1 and the whole merged list renumbers wrongly.
      occurredAt: entry.occurredAt,
      clockTimeMs: clockOnWire(entry),
      scoringSide: entry.firstStrikerColor ?? null,
      scoreDelta,
      defenderDelta,
      no_exchange_reason: entry.noExchangeReason ?? null,
      round_number: round,
      // As the server will list it: the buttons as pressed and who was on (survivor's tally).
      first_striker_color: entry.firstStrikerColor ?? null,
      first_strike_value: entry.firstStrikeValue ?? null,
      afterblow_value: entry.afterblowValue ?? null,
      first_strike_target: entry.firstStrikeTarget ?? null,
      afterblow_target: entry.afterblowTarget ?? null,
      red_position: entry.redStamp?.position ?? null,
      blue_position: entry.blueStamp?.position ?? null,
      pending: true,
    });
  }

  return { exchanges, penalties, protests, unpricedCardUuids, cardKeys: pricer.cardKeys };
}

/** One queued protest as a row of the history: the server's row, as the server will list it. */
function pendingProtestRow(entry: OutboxEntry, round: number | null): MatchProtest {
  return {
    id: entry.clientUuid,
    client_uuid: entry.clientUuid,
    match_id: entry.matchId,
    registration_id: entry.registrationId ?? null,
    team_id: entry.teamId ?? null,
    sequence: entry.sequence,
    round_number: round,
    clock_time_ms: clockOnWire(entry),
    occurred_at: entry.occurredAt,
    voided: false,
    pending: true,
  };
}

/**
 * A side's count of protests, server rows PLUS the queue: the protest
 * chip's number. The rule of the card chips (`cardCountFor`): a voided server
 * row counts for nothing, and `pending` must already be deduped against
 * `server` (`pendingRowsForMatch` does it), or a protest in the drain window
 * is counted twice.
 */
export function protestCountFor(args: {
  server: readonly MatchProtest[];
  pending: readonly MatchProtest[];
  sideId: string | null;
}): number {
  return protestsOf(args).length;
}

/**
 * The protests the chip counts (`protestCountFor`): the side's live server
 * rows, then the queue's. "Live" is the TV chip's rule too (`liveProtestsOf`).
 * `sideId` is the side key: a Fighter's Registration or a team.
 */
export function protestsOf(args: {
  server: readonly MatchProtest[];
  pending: readonly MatchProtest[];
  sideId: string | null;
}): MatchProtest[] {
  const { server, pending, sideId } = args;
  return [...liveProtestsOf(server, sideId), ...liveProtestsOf(pending, sideId)];
}

/**
 * A side's count of one card colour, server rows PLUS the queue.
 *
 * The chip under the club name read the server only, so offline it froze: the
 * referee issued the fighter's second yellow and the counter stayed at one.
 * That is the counter they look at before deciding whether the next offence in
 * the group escalates, which makes a frozen one worse than most stale numbers.
 *
 * `pending` must already be deduped against `server` — `pendingRowsForMatch`
 * does it — or a card in the drain window is counted twice.
 */
export function cardCountFor(args: {
  server: readonly Penalty[];
  pending: readonly Penalty[];
  sideId: string | null;
  card: PenaltyCard;
}): number {
  const { server, pending, sideId, card } = args;
  const mine = (p: Penalty) => !p.voided && isRowOfSide(p, sideId) && p.card === card;
  return server.filter(mine).length + pending.filter(mine).length;
}

/**
 * Queued cards against ONE side, split by whether the pad could price them.
 *
 * Per side because the caption sits under a single side's numeral.
 * The count this replaced was the whole match's, so a card against blue was
 * announced under red's score too.
 *
 * PRICED IS NOT "WORTH SOMETHING". A yellow and a black are both worth zero
 * under the built-in rulebook, and a card the pad fully accounted for belongs
 * in the "included" line however little it moved the number — that line is the
 * only thing telling the referee the tablet heard the commonest card there is.
 * Only a card the pad could not work out at all goes in the other line.
 */
export function queuedCardsFor(args: {
  pending: readonly Penalty[];
  unpricedCardUuids: readonly string[];
  sideId: string | null;
}): { priced: number; unpriced: number } {
  const { pending, unpricedCardUuids, sideId } = args;
  const unpriced = new Set(unpricedCardUuids);
  const mine = pending.filter((p) => isRowOfSide(p, sideId));
  const notPriced = mine.filter((p) => p.client_uuid && unpriced.has(p.client_uuid)).length;
  return { priced: mine.length - notPriced, unpriced: notPriced };
}

/**
 * What the whole queue adds to each side's score — hits and cards together.
 *
 * ONE OWNER. This used to take exchanges alone and its docblock explained that
 * a card contributed nothing because the pad could not price one. It can now,
 * so a caller that summed only the exchanges would present an incomplete number
 * as a whole one. Taking both lists is what makes that impossible to get wrong
 * by omission.
 *
 * A card's delta lands on the CARDED side, negative in the usual case — the
 * same arithmetic `recomputeMatchScore` does server-side. A card is placed by
 * its side key (`isRowOfSide`): a team's card names no Registration, and a
 * team side has none, so a Registration test would read `null === null` and
 * put it under both sides.
 *
 * No round filter here: this adds up the rows it is given. A queue can hold the
 * rows of more than one round since a best-of bout runs with no network (a
 * queued "Start round 2" between them), so `padSeries` gives this the rows of
 * ONE round (each queued row carries its `round_number`). The server filters by
 * round the same way (`recomputeBestOfRounds` scores only the open round's
 * hits and cards).
 *
 * An unpriced card carries `score_delta: 0` and so adds nothing here. That is
 * only honest if the caller shows the count `pendingRowsForMatch` returns
 * alongside it.
 */
export function provisionalDeltas(args: {
  exchanges: readonly ExchangeRow[];
  penalties: readonly Penalty[];
  /** The bout's side keys (`sideKey`): a Registration id or a team id, null while unknown. */
  redSideId: string | null;
  blueSideId: string | null;
}): { red: number; blue: number } {
  const { exchanges, penalties, redSideId, blueSideId } = args;
  let red = 0;
  let blue = 0;
  for (const row of exchanges) {
    const striker = row.scoringSide;
    if (!striker) continue;
    if (striker === 'red') {
      red += row.scoreDelta ?? 0;
      blue += row.defenderDelta ?? 0;
    } else {
      blue += row.scoreDelta ?? 0;
      red += row.defenderDelta ?? 0;
    }
  }
  for (const penalty of penalties) {
    if (penalty.voided) continue;
    // A side not known yet takes no card's delta (`isRowOfSide`).
    if (isRowOfSide(penalty, redSideId)) red += penalty.score_delta;
    if (isRowOfSide(penalty, blueSideId)) blue += penalty.score_delta;
  }
  return { red, blue };
}
