'use client';

import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { supabase } from '@/lib/supabase';
import {
  createCoalescer,
  deriveFreshness,
  shouldStartFallbackPoll,
  type Freshness,
} from '@myclash/ui';
import { boutPoll } from './bout-poll';
import { useDocumentVisible } from './use-document-visible';
import {
  mapMatchRow,
  type ExchangeRow,
  type ExchangeType,
  type MatchPenaltyRow,
  type MatchProtest,
  type MatchRow,
} from './match-row';

// Supabase Realtime postgres_changes payloads use raw DB column names (snake_case).
interface ExchangeChangeRaw {
  id: string;
  match_id: string;
  sequence: number;
  type: ExchangeType;
  first_striker_color: 'red' | 'blue' | null;
  afterblow_value: number | null;
  no_exchange_reason: string | null;
  red_score_delta: number;
  blue_score_delta: number;
  clock_time_ms: number | null;
  round_number: number | null;
  occurred_at: string;
  voided: boolean;
  corrected_exchange_id: string | null;
}

interface MatchPenaltyChangeRaw extends MatchPenaltyRow {
  match_id: string;
}

/**
 * Derive the API's exchange aliases from a raw realtime row, so realtime and
 * server-fetched rows share one shape.
 */
function toExchangeRow(raw: ExchangeChangeRaw): ExchangeRow {
  const scoringSide =
    raw.type === 'clean' || raw.type === 'afterblow' ? raw.first_striker_color : null;
  const scoreDelta =
    scoringSide === 'red'
      ? raw.red_score_delta
      : scoringSide === 'blue'
        ? raw.blue_score_delta
        : null;
  // Defender's NETTED afterblow points (the opposite side's delta) — 0 in
  // deductive mode, the raw afterblow in full. Mirrors the API's listExchanges.
  const defenderDelta =
    raw.type === 'afterblow'
      ? scoringSide === 'red'
        ? raw.blue_score_delta
        : scoringSide === 'blue'
          ? raw.red_score_delta
          : null
      : null;
  return {
    id: raw.id,
    sequence: raw.sequence,
    type: raw.type,
    voided: raw.voided,
    // REQUIRED by the shared timeline: `orderedWithNumbers` sorts on it, so a
    // live-inserted row missing it would sort to the front of the ascending
    // pass and get numbered #1 until the next refresh repaired it.
    occurredAt: raw.occurred_at,
    no_exchange_reason: raw.no_exchange_reason,
    scoringSide,
    scoreDelta,
    defenderDelta,
    clockTimeMs: raw.clock_time_ms,
    // Carried so a live-inserted row can be filtered to the open round like a
    // fetched one; without it a best-of bout's flow would fold every round in.
    round_number: raw.round_number,
    corrected_exchange_id: raw.corrected_exchange_id,
  };
}

/** Who stands on each side, as one key: a Registration's or a team's id. */
const sidesOf = (match: Pick<MatchRow, 'redSideId' | 'blueSideId'>) =>
  `${match.redSideId ?? ''}|${match.blueSideId ?? ''}`;

export interface MatchLiveChannelOptions {
  matchId: string;
  /** A completed / voided match is static — no channel, no poll, no banner. */
  isFinal: boolean;
  /**
   * The bout as last read or pushed. Drives the poll only (`boutPoll`): its
   * status sets the cadence — a running bout is refetched every few seconds,
   * anything else slowly — and a bout hidden from the public is polled under a
   * live channel. Deliberately NOT a dependency of the channel effect: a status
   * change must not tear down and rejoin the websocket.
   */
  match: Pick<MatchRow, 'status' | 'hiddenFromPublic' | 'redSideId' | 'blueSideId'>;
  /** `disable_realtime` kill-switch: skip the websocket, poll only. */
  realtimeDisabled: boolean;
  /**
   * Full refetch INCLUDING `/summary`. Used for the reconnect backfill, where a
   * referee or config change made during the outage has to land too. False when it did not read
   * the bout.
   */
  refresh: () => Promise<boolean>;
  /** Volatile-state refetch, no `/summary`. Used by the fallback poll. False when it read nothing. */
  refreshLive: () => Promise<boolean>;
  setMatch: Dispatch<SetStateAction<MatchRow>>;
  setExchanges: Dispatch<SetStateAction<ExchangeRow[]>>;
  setPenalties: Dispatch<SetStateAction<MatchPenaltyRow[]>>;
  setProtests: Dispatch<SetStateAction<MatchProtest[]>>;
  /**
   * Re-reads who is on the piste (`/matches/:id/lineups`). A line-up's realtime row carries no
   * name, so the channel never merges it: it asks for the list, coalesced (slice 2b, call 10).
   */
  refreshLineups: () => Promise<void>;
}

/**
 * Keeps the public match page live: a Supabase realtime channel with eight
 * `postgres_changes` bindings, plus a polling fallback for when that channel
 * cannot connect.
 *
 * The fallback is not optional decoration. Two failure modes reach it:
 *
 *   1. The `disable_realtime` kill-switch, flipped during an incident.
 *   2. A websocket that will not open at all. Under `deploy.sh --dev-certs` the
 *      edge serves Let's Encrypt STAGING certificates; a browser lets a visitor
 *      click through the interstitial to LOAD the page but does not extend that
 *      exception to the WebSocket handshake, so supabase-js reports
 *      CHANNEL_ERROR and never rejoins. Before this fallback existed the page
 *      froze on its server-rendered snapshot for the rest of the bout, showing a
 *      "Reconnecting…" banner that never resolved.
 *
 * The poll is a SECOND effect, not part of the channel effect, so that changing
 * its cadence (status, tab visibility) never tears down and rejoins the
 * websocket. For a public bout the two cannot run at once: the poll is gated on
 * `degraded`, which the subscribe callback clears the instant the channel
 * reports SUBSCRIBED. That state gate — not shared closure scope — is what keeps
 * them mutually exclusive, which is the property the surfaces that learned this
 * the hard way actually needed (see `useLiveMatch` in `@myclash/ui`). A bout
 * hidden from the public is the exception, on purpose: its channel is up and
 * silent, so the poll runs beside it (`boutPoll`, ruling 92).
 *
 * Returns a FRESHNESS state, not a boolean. The page used to get `connected`
 * and decide for itself that a working poll still deserved a banner — honest,
 * but not the same judgement the TV board made about the same condition. Both
 * now go through `deriveFreshness` in `@myclash/ui`, which distinguishes
 * `polling` (slower) from `stale` (not arriving), so the two surfaces can keep
 * rendering it differently without disagreeing about what is true.
 *
 * And `landed`: from here on a change is news, and may move (DESIGN.md, "Layout and motion"). True
 * once a poll has read the bout, or once the channel is up: at its first join it reads nothing and
 * the server's picture stands; after a drop, once the catch-up read has landed. The channel of a
 * bout hidden from the public brings nothing, so there only the poll counts. Never false again.
 */
export function useMatchLiveChannel({
  matchId,
  isFinal,
  match,
  realtimeDisabled,
  refresh,
  refreshLive,
  setMatch,
  setExchanges,
  setPenalties,
  setProtests,
  refreshLineups,
}: MatchLiveChannelOptions): { freshness: Freshness; landed: boolean } {
  // Optimistic: the chip must not flash in the moment before the channel
  // reports SUBSCRIBED.
  const [connected, setConnected] = useState(true);
  // The channel's own last word, kept beside `connected` because
  // `deriveFreshness` needs to tell "never joined" from "joined then dropped".
  const [channelStatus, setChannelStatus] = useState<string | null>(null);
  // When a payload last landed. This, not the socket state, is what makes
  // "stale" answerable — a poll that stops landing is invisible to the channel. The server's
  // picture landed when the page opened: a hidden bout whose polls all fail has no other stamp.
  const [lastUpdateAt, setLastUpdateAt] = useState(() => Date.now());
  const [landed, setLanded] = useState(false);
  const [now, setNow] = useState(0);
  const wasDisconnected = useRef(false);
  const visible = useDocumentVisible();
  // Who stands on each side, as last drawn: a colour swap moves each team whole (closing D Minor
  // 2). Read by the channel, which must not rejoin when the bout changes.
  const sides = useRef(sidesOf(match));
  const hidden = useRef(match.hiddenFromPublic);
  useEffect(() => {
    sides.current = sidesOf(match);
    hidden.current = match.hiddenFromPublic;
  });

  // The kill-switch degrades us before any channel exists, so it is folded in
  // here rather than tracked as state.
  const degraded = realtimeDisabled || !connected;
  const cadence = boutPoll({ isFinal, degraded, match, visible, channelStatus });

  // A slow tick, running ONLY while the page polls.
  //
  // `stale` is the one state that becomes true with no event to announce it —
  // nothing arriving is precisely the condition — so something has to re-render
  // for it to be noticed. Calling Date.now() during render would do it, but
  // that is an impure render (the React Compiler rejects it) and it would make
  // freshness a value that changes without anything re-rendering.
  //
  // Not started for a public bout with its channel up: a healthy page must not
  // re-render once a second forever. A hidden bout's poll does tick all day. `now`
  // stays 0 until the first tick, which `deriveFreshness` clamps to an age of 0 —
  // "just started polling", which is exactly right for the first second.
  useEffect(() => {
    if (cadence.pollMs === null) return;
    const id = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [cadence.pollMs]);

  useEffect(() => {
    if (cadence.pollMs === null) return;
    // Stamped only when a refetch READ the bout. A stamp on each poll would make
    // one that fires and fails look exactly like one that works, which is the
    // condition `stale` exists to catch.
    const poll = async () => {
      if (!(await refreshLive())) return;
      setLanded(true);
      setLastUpdateAt(Date.now());
    };
    // Fire once immediately: on starting to poll the page is stale from this
    // instant, and on a cadence change the new speed should take effect now.
    void poll();
    const timer = setInterval(() => void poll(), cadence.pollMs);
    return () => clearInterval(timer);
  }, [cadence.pollMs, refreshLive]);

  useEffect(() => {
    // Finished matches don't stream — no channel at all.
    if (isFinal) return;
    // Kill-switch path: no websocket. `degraded` is already true, so the poll
    // effect above is running; there is nothing to do here.
    if (realtimeDisabled) return;

    // One read for a burst of line-up rows (a reset voids them all at once).
    const lineups = createCoalescer(refreshLineups, 200);
    const whole = createCoalescer(async () => void (await refresh()), 200);
    const channel = supabase
      .channel(`match:${matchId}:live`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'exchanges', filter: `match_id=eq.${matchId}` },
        (payload) => {
          const raw = payload.new as ExchangeChangeRaw;
          setExchanges((prev) => {
            if (prev.some((e) => e.id === raw.id)) return prev;
            return [...prev, toExchangeRow(raw)];
          });
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'exchanges', filter: `match_id=eq.${matchId}` },
        (payload) => {
          const raw = payload.new as ExchangeChangeRaw;
          setExchanges((prev) => prev.map((e) => (e.id === raw.id ? toExchangeRow(raw) : e)));
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'match_penalties',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          const raw = payload.new as MatchPenaltyChangeRaw;
          setPenalties((prev) => {
            if (prev.some((penalty) => penalty.id === raw.id)) return prev;
            return [...prev, raw];
          });
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'match_penalties',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          const raw = payload.new as MatchPenaltyChangeRaw;
          setPenalties((prev) => prev.map((penalty) => (penalty.id === raw.id ? raw : penalty)));
        },
      )
      // A protest's raw row is its wire shape: merged by id, as a card's is.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'match_protests',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          const raw = payload.new as MatchProtest;
          setProtests((prev) => {
            if (prev.some((protest) => protest.id === raw.id)) return prev;
            return [...prev, raw];
          });
        },
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'match_protests',
          filter: `match_id=eq.${matchId}`,
        },
        (payload) => {
          const raw = payload.new as MatchProtest;
          setProtests((prev) => prev.map((protest) => (protest.id === raw.id ? raw : protest)));
        },
      )
      // Who is on: the raw row carries no name, so the list is read again, never merged.
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'match_lineups', filter: `match_id=eq.${matchId}` },
        () => lineups.schedule(),
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` },
        (payload) => {
          const next = mapMatchRow(payload.new as Record<string, unknown>);
          setMatch(next);
          // Another side (a colour swap, a side filled): the names are the summary's, and who
          // is on follows the team. The whole bout is read again, the summary with it.
          if (sidesOf(next) === sides.current) return;
          sides.current = sidesOf(next);
          whole.schedule();
        },
      )
      .subscribe((status) => {
        setChannelStatus(status);
        if (status === 'SUBSCRIBED') {
          // Clears `degraded`, which stops a public bout's poll.
          setConnected(true);
          const arm = () => !hidden.current && setLanded(true);
          if (!wasDisconnected.current) {
            arm();
            return;
          }
          // Re-fetch to catch any changes missed during the disconnection window.
          wasDisconnected.current = false;
          void refresh().then((read) => read && arm());
        } else if (shouldStartFallbackPoll(status)) {
          // Sets `degraded`, which starts the poll effect.
          setConnected(false);
          // The picture is as old as the drop. Once: the channel says it again at each retry.
          if (!wasDisconnected.current) setLastUpdateAt(Date.now());
          wasDisconnected.current = true;
        }
      });

    return () => {
      lineups.cancel();
      whole.cancel();
      void supabase.removeChannel(channel);
    };
  }, [
    matchId,
    isFinal,
    realtimeDisabled,
    refresh,
    setMatch,
    setExchanges,
    setPenalties,
    setProtests,
    refreshLineups,
  ]);

  // Re-derived on every render rather than stored: `stale` is a function of how
  // long ago the last payload landed, so a stored value would only ever change
  // when something else re-rendered — it would go stale about staleness.
  const freshness = deriveFreshness({
    realtimeDisabled,
    channelStatus: cadence.channelStatus,
    pollMs: cadence.pollMs ?? undefined,
    lastUpdateAt,
    now,
  });
  return { freshness, landed };
}
