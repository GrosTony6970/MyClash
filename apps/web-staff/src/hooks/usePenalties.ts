'use client';

import { useCallback, useEffect, useState } from 'react';
import type { PenaltyCard, Penalty as MatchPenalty } from '@myclash/ui';
import type { ExistingPenaltyForSanction } from '@myclash/types';
import { listAfterRead, readBoutList, type ShownList } from '../lib/bout-list-read';
import { fetchWithCache } from '../offline/cached-reads';
import { readPenaltyCatalogue } from '../lib/penalty-catalogue';

// The card union and the `match_penalties` wire row are declared once in
// @myclash/ui (packages/ui/src/types/match-events.ts) because the shared
// timeline builder and the TV display need them too. Re-exported here so this
// hook stays the import site every consumer already uses. `export type` is
// required — isolatedModules is on.
export type { PenaltyCard, MatchPenalty };

export interface PenaltyRulesetEntry {
  id: string;
  group_number: number;
  /** TEXT since migration 0071: `"8"`, `"R7a"`. */
  ref_number: string;
  short_name: string;
  description: string;
  /** Card colours this entry triggers (subset of the ruleset's card set). */
  sanctions: PenaltyCard[];
}

export interface PenaltyRuleset {
  id: string;
  name: string;
  /**
   * Where prior offences are counted from: 'match' or across the tournament.
   * On the wire since the endpoint was written — `getRuleset` selects `*` — and
   * dropped by this type until the pad needed to resolve a card itself.
   */
  accumulation_scope?: string | null;
  /** Per-card point cost. Same story: always sent, never declared. */
  yellow_card_points?: number | null;
  red_card_points?: number | null;
  black_card_points?: number | null;
  penalty_ruleset_entries?: PenaltyRulesetEntry[];
  /** The names of its groups, by group number; a group with none is "Group N". */
  group_names?: Record<string, string> | null;
}

/** Prior cards the two fighters are accumulating against, from the API. */
interface PenaltyScope {
  accumulationScope: string;
  priors: Record<string, ExistingPenaltyForSanction[]>;
}

interface UsePenaltiesResult {
  ruleset: PenaltyRuleset | null;
  /**
   * Prior offences per side key (a Registration or a team; a team's of this
   * Match only, ruling 976), straight from `/penalty-scope`, or null
   * when that read has not landed.
   *
   * NULL IS LOAD-BEARING and must reach the caller as null. `resolveCard` below
   * degrades to the first-occurrence card when it is missing, which is the
   * right trade for labelling a button; a caller pricing a card into a score
   * needs to know it is looking at a degraded answer. That endpoint is also the
   * only one of the three here that is not `@Public()`, so it can stay null
   * indefinitely on a lapsed session while the other two succeed.
   */
  priors: Record<string, ExistingPenaltyForSanction[]> | null;
  penalties: MatchPenalty[];
  /** Non-voided penalties only — what the operator typically wants. */
  active: MatchPenalty[];
  /** Set of card colours the ruleset uses (derived from entry sanctions). */
  ruleSetCards: PenaltyCard[];
  loading: boolean;
  /** The server refused the bout's cards, and no list is on screen: a count of 0 would be a guess. */
  unread: boolean;
  /**
   * The catalogue: `read` (it may be empty), `missing` when no read gave it and the tablet keeps
   * none, `reading` before the first answer. Only `read` may say "no penalties configured".
   */
  catalogue: 'reading' | 'read' | 'missing';
  refresh: () => void;
}

const ALL_CARDS: PenaltyCard[] = ['yellow', 'red', 'black'];
const NO_ROWS: MatchPenalty[] = [];

/**
 * Centralised penalty + ruleset fetch. Used by:
 *   - the per-side penalty picker (ruleset entries)
 *   - the per-side card-counter chips under the club name
 *   - the centre column's unified events list (rendered alongside
 *     exchanges)
 *
 * Two fetches resolved in parallel: `/penalty-ruleset` and
 * `/penalties`. Re-runs when `refreshKey` is bumped (after each
 * applied or voided penalty).
 */
export function usePenalties(
  apiUrl: string,
  matchId: string | null | undefined,
  refreshKey: number,
  /** The bout's Tournament: the catalogue is kept by it too (`penalty-catalogue.ts`). */
  tournamentId?: string | null,
  /** Where the catalogue of the bout's own card rules is kept; null without its rules. */
  cardKey?: string | null,
): UsePenaltiesResult {
  const [ruleset, setRuleset] = useState<PenaltyRuleset | null>(null);
  const [scope, setScope] = useState<PenaltyScope | null>(null);
  const [list, setList] = useState<ShownList<MatchPenalty> | null>(null);
  const [loading, setLoading] = useState(false);
  const [refused, setRefused] = useState(false);
  const [catalogue, setCatalogue] = useState<UsePenaltiesResult['catalogue']>('reading');

  const refresh = useCallback(() => {
    if (!matchId) return;
    const controller = new AbortController();
    setLoading(true);
    Promise.all([
      // The catalogue is SETUP data — which entries exist and what card each
      // one carries — so it is cached on the tablet. Without it an offline pad
      // shows an empty penalty picker and no referee can card anyone.
      readPenaltyCatalogue<PenaltyRuleset | null>(
        apiUrl,
        matchId,
        { cardKey, tournamentId },
        controller.signal,
      ),
      // The cards themselves are live match state. With no network the read
      // gives the rows the tablet kept, under the bout's own rule: a copy is
      // shown only when the server cannot be reached (`bout-list-read.ts`).
      readBoutList<MatchPenalty>(apiUrl, matchId, 'penalties', controller.signal),
      // Prior offences in the ruleset's accumulation scope. Cached for the same
      // reason the catalogue is: at tournament scope these live in OTHER
      // matches, so an offline pad cannot re-derive them and would silently
      // under-count the occurrence — showing yellow where the server issues red.
      fetchWithCache<PenaltyScope>(apiUrl, `/api/v1/matches/${matchId}/penalty-scope`, {
        credentials: 'include',
        signal: controller.signal,
      }),
    ])
      .then(([rulesetResult, cardsRead, scopeResult]) => {
        if (controller.signal.aborted) return;
        if (rulesetResult) {
          setRuleset(rulesetResult.body);
        }
        // A read after a good one takes nothing away.
        setCatalogue((now) => (rulesetResult || now === 'read' ? 'read' : 'missing'));
        setList((now) => listAfterRead(now, matchId, cardsRead));
        setRefused(cardsRead.kind === 'failed');
        if (scopeResult) {
          setScope(scopeResult.body);
        }
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error('[pad] the cards could not be read', err);
        setRefused(true);
        setCatalogue((now) => (now === 'read' ? now : 'missing'));
      })
      .finally(() => {
        setLoading(false);
      });
    return () => controller.abort();
  }, [apiUrl, matchId, tournamentId, cardKey]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh() kicks off the fetch (sets loading); intentional on mount/refresh.
    const cleanup = refresh();
    return cleanup;
  }, [refresh, refreshKey]);

  const penalties = list?.rows ?? NO_ROWS;
  const active = penalties.filter((p) => !p.voided);

  // Derive the set of card colours actually used by this ruleset's
  // entries. Falls back to the full {yellow, red, black} set if the
  // ruleset doesn't enumerate any entries with sanctions.
  const ruleSetCards = (() => {
    const seen = new Set<PenaltyCard>();
    for (const entry of ruleset?.penalty_ruleset_entries ?? []) {
      for (const card of entry.sanctions) seen.add(card);
    }
    if (seen.size === 0) return ALL_CARDS;
    return ALL_CARDS.filter((c) => seen.has(c));
  })();

  return {
    ruleset,
    priors: scope?.priors ?? null,
    penalties,
    active,
    ruleSetCards,
    loading,
    unread: refused && list?.matchId !== matchId,
    catalogue,
    refresh,
  };
}
