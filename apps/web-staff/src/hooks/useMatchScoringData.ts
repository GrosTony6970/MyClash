'use client';

/**
 * Everything the scoring pad knows about one match's events, read ONCE.
 *
 * WHY THIS EXISTS. `usePenalties` makes three requests and `useExchanges` one,
 * and both re-run whenever `refreshKey` bumps — which is every scored hit. Four
 * components were calling them: `ScoringColumn` twice (it renders once per
 * fighter), `ScoringCenterControls`, and `MatchCorrectionsDrawer`. The drawer
 * looks conditional and is not: `MatchView` mounts it unconditionally and its
 * `if (!open) return null` sits BELOW the hooks, so a shut drawer fetched
 * exactly as hard as an open one. Fourteen requests per hit, on hall wifi,
 * which is the network this app exists to survive.
 *
 * Now `MatchView` calls this once and hands the result down as one prop. Four
 * requests per hit, five since the protests are read too (`useProtests`), six
 * on a team bout, whose line-ups are read too (`useLineups`).
 *
 * WHY A PROP AND NOT A CONTEXT. Every consumer is a DIRECT child of
 * `MatchView`, so there is no drilling depth for a context to remove — and a
 * prop makes `tsc` prove each one is wired rather than leaving it to a runtime
 * lookup. Prop count is unchanged either way: each child trades the
 * `refreshKey` it only used to feed these hooks for the result itself.
 *
 * WHAT IT DELIBERATELY DOES NOT OWN. `MatchResultOverlay` and the corrections
 * drawer both need the SERVER lists, never the merged ones — a queued row in
 * `buildBoutFlow` would chart a hit that has not landed. Both lists are exposed
 * separately for that reason; the merge is the caller's decision, not this
 * hook's.
 */

import { useEffect, useMemo, useState } from 'react';
import type { ExchangeRow, MatchProtest, Penalty } from '@myclash/ui';
import type { ScoringUnit, TournamentScoringConfig } from '@myclash/types';
import type { MatchInfo } from '../components/MatchView';
import type { UnionRow } from '../offline/kept-lineups';
import { useExchanges } from './useExchanges';
import { useLineups } from './useLineups';
import { useProtests } from './useProtests';
import {
  usePenalties,
  type PenaltyCard,
  type PenaltyRuleset,
  type PenaltyRulesetEntry,
} from './usePenalties';
import { usePendingOutbox } from './usePendingOutbox';
import { kindOf, type OutboxEntry } from '../offline/db';
import { notTakenBack, useTakenBack } from './useTakenBack';
import {
  cardCountFor,
  pendingRowsForMatch,
  protestCountFor as protestCount,
  queuedCardsFor as queuedCardsOfSide,
} from '../offline/pending-events';
import { priorsWithQueued, resolveEntryCard } from '../offline/resolve-entry-card';
import { dropSent } from '../offline/sent-store';
import { sentHitsOnScreen, spentOf, type SentRow } from '../offline/sent-rows';

export interface MatchScoringData {
  // ── What the server has ────────────────────────────────────────────────────
  ruleset: PenaltyRuleset | null;
  ruleSetCards: PenaltyCard[];
  /**
   * Non-voided server rows the referee has not taken back (`useTakenBack`).
   * NOT merged with the queue — see the docblock.
   */
  activeExchanges: ExchangeRow[];
  activePenalties: Penalty[];
  /** The server's protests, by the same rule. They number nothing in the history. */
  activeProtests: MatchProtest[];

  // ── What the tablet is still holding ───────────────────────────────────────
  /** Queued rows the server has not acknowledged, deduped on `client_uuid`. */
  pendingExchanges: ExchangeRow[];
  pendingPenalties: Penalty[];
  /** Queued protests, deduped the same way. The result screen's history never takes them. */
  pendingProtests: MatchProtest[];
  /**
   * Queued cards the pad could not put a price on. Non-zero means the score
   * below is incomplete and a surface showing it must say so.
   */
  unpricedCards: number;
  /**
   * Queued cards against ONE side, split by whether the pad could price
   * them. Per side because the caption sits under a single side's
   * numeral — the count it replaced was the whole match's, so a card against
   * blue was announced under red's score too.
   *
   * Every helper here takes a side key (`sideOf`): a Fighter's Registration or
   * a team. Null is a side still to come, and nobody's.
   */
  queuedCardsFor: (sideId: string | null) => { priced: number; unpriced: number };
  /**
   * The "Start round" and "End round" rows the tablet still holds of this bout,
   * in the order they were made. `padSeries` reads the rounds from them.
   */
  queuedRoundPresses: OutboxEntry[];
  /**
   * The inbox holds a refused row of this bout. Read WITH the rows above, in
   * one state: the rounds are computed from both (`usePendingOutbox`).
   */
  boutHeld: boolean;
  /**
   * The hits the server took that the list on screen has not brought yet, each with the round the
   * server put it in (`sent-rows.ts`, ruling 1294). The swap cue's counter of Exchanges counts them,
   * and nothing else does: never the rounds, the board or a decision (review FX2 I-A).
   */
  sentExchanges: SentRow[];
  /**
   * Who is on, as the tablet knows it: the kept line-ups and the queued changes of fighter, one row
   * per team and turn (`useLineups`). `onPisteOf` and `nextTurnOf` read it. None on a bout with no team.
   */
  lineups: UnionRow[];

  // ── Helpers ────────────────────────────────────────────────────────────────
  countFor: (sideId: string | null, card: PenaltyCard) => number;
  /** A side's protests: the server's and the tablet's, each counted once (`protestCountFor`). */
  protestCountFor: (sideId: string | null) => number;
  /**
   * Which card this entry will ACTUALLY produce for this side, counting the
   * offences it already has in the same rule group: the server's, and the
   * cards this tablet still holds. A team's offences are of this Match only
   * (ruling 976): the server sends them so.
   *
   * The picker used to show `entry.sanctions[0]`, always the FIRST-occurrence
   * card. On a fighter's second offence in a group the button said yellow and
   * the server issued red.
   */
  resolveCard: (entry: PenaltyRulesetEntry, sideId: string | null) => PenaltyCard | undefined;
  refreshExchanges: () => void;
}

export function useMatchScoringData(args: {
  apiUrl: string;
  matchId: string;
  /** The bout's Tournament, when its summary was read: its catalogue is kept by it too. */
  tournamentId?: string | null;
  /** Where the catalogue of the bout's own card rules is kept (`cardCatalogueKey`); null for a
   *  bout read without its rules. */
  cardKey?: string | null;
  /** The bout's team sides: a bout with none reads no line-up. */
  teams: Pick<MatchInfo, 'redTeamId' | 'blueTeamId'>;
  refreshKey: number;
  config: TournamentScoringConfig;
  /** The bout's scoring unit, from the format `rulesOnPad` gives: it prices a queued hit. */
  scoringUnit: ScoringUnit;
  /**
   * The SyncEngine's pending count, NOT a per-match one.
   *
   * This is what notices each hit a BACKGROUND drain sends. `refreshKey` bumps
   * on the referee's own actions and once at the END of a send (`useSendEnded`);
   * a reconnect empties the queue hit by hit, and without this the provisional
   * score and the queued
   * timeline rows would sit on screen after the server had already accepted
   * them. `ScoringCenterControls` used to derive its own count on
   * `[matchId, refreshKey]`, which collapses to `refreshKey` and cannot see a
   * drain — that copy is gone.
   */
  syncPendingCount: number;
  /** The engine's count of refused rows: a Discard in the inbox moves it. */
  syncRejectedCount: number;
}): MatchScoringData {
  const { apiUrl, matchId, refreshKey, config, scoringUnit } = args;
  // A hit the server took before the screen opened is in its first read of the list of hits.
  const [openedAt] = useState(() => performance.now());

  const takenBack = useTakenBack(refreshKey, args.syncPendingCount);
  const {
    askedAt,
    active: serverExchanges,
    refresh: refreshExchanges,
  } = useExchanges(apiUrl, matchId, refreshKey);
  const {
    ruleset,
    priors,
    ruleSetCards,
    active: serverPenalties,
  } = usePenalties(apiUrl, matchId, refreshKey, args.tournamentId, args.cardKey);
  const { active: serverProtests } = useProtests(apiUrl, matchId, refreshKey);
  const lineups = useLineups(apiUrl, matchId, args.teams, refreshKey, args.syncPendingCount);
  const activeExchanges = notTakenBack(serverExchanges, takenBack);
  const activePenalties = notTakenBack(serverPenalties, takenBack);
  const activeProtests = notTakenBack(serverProtests, takenBack);

  const outbox = usePendingOutbox(
    matchId,
    refreshKey,
    args.syncPendingCount,
    args.syncRejectedCount,
  );
  const { entries: pendingEntries, held: boutHeld, sent } = outbox;
  // A hit no read counts again (a read of the list that left after it has landed) leaves the store.
  useEffect(() => {
    void dropSent(spentOf(sent, askedAt));
  }, [sent, askedAt]);

  const pending = useMemo(
    () =>
      pendingRowsForMatch({
        entries: pendingEntries,
        config,
        scoringUnit,
        serverExchanges: activeExchanges,
        serverPenalties: activePenalties,
        serverProtests: activeProtests,
        // The catalogue and the prior offences the pad already holds — enough
        // to say what a queued card will cost. Null in either slot means it
        // cannot, and the count below says how many it could not.
        pricing: { ruleset, priors },
      }),
    [
      pendingEntries,
      config,
      scoringUnit,
      activeExchanges,
      activePenalties,
      activeProtests,
      ruleset,
      priors,
    ],
  );

  // The hits the server took count in the swap counter of Exchanges until a read of the list that
  // left after them has landed, and none the list or the queue holds: each hit counts once (1294).
  const sentExchanges = useMemo(() => {
    const rows = [...activeExchanges, ...pending.exchanges];
    const counted = new Set(rows.flatMap((row) => (row.client_uuid ? [row.client_uuid] : [])));
    return sentHitsOnScreen(sent, { askedAt: askedAt ?? openedAt, takenBack, counted });
  }, [sent, askedAt, openedAt, takenBack, activeExchanges, pending.exchanges]);

  const queuedRoundPresses = useMemo(
    () => pendingEntries.filter((entry) => kindOf(entry) === 'round'),
    [pendingEntries],
  );

  const countFor = (sideId: string | null, card: PenaltyCard) =>
    cardCountFor({ server: activePenalties, pending: pending.penalties, sideId, card });

  const protestCountFor = (sideId: string | null) =>
    protestCount({ server: activeProtests, pending: pending.protests, sideId });

  // Same function the server calls (`resolveEntryCard`), on the offences the
  // server will count: the ones it told the pad and the cards the tablet holds.
  // The server's priors are keyed by side key (ruling 976). A side with no
  // Fighter yet has no offence: the first card of the entry.
  const resolveCard = (entry: PenaltyRulesetEntry, sideId: string | null) =>
    sideId === null
      ? entry.sanctions[0]
      : resolveEntryCard(
          entry,
          sideId,
          priorsWithQueued(priors?.[sideId], pending.penalties, sideId),
        );

  const queuedCardsFor = (sideId: string | null) =>
    queuedCardsOfSide({
      pending: pending.penalties,
      unpricedCardUuids: pending.unpricedCardUuids,
      sideId,
    });

  return {
    ruleset,
    ruleSetCards,
    activeExchanges,
    activePenalties,
    activeProtests,
    pendingExchanges: pending.exchanges,
    pendingPenalties: pending.penalties,
    pendingProtests: pending.protests,
    unpricedCards: pending.unpricedCardUuids.length,
    queuedCardsFor,
    queuedRoundPresses,
    boutHeld,
    sentExchanges,
    lineups,
    countFor,
    protestCountFor,
    resolveCard,
    refreshExchanges,
  };
}
