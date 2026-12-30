'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { AfterblowButton, CleanButton } from '@myclash/types';
import { tapCue } from '../lib/pad-cue';
import type { BoutNames } from '../offline/db';
import { enqueue } from '../offline/outbox';
import type { BoutSides } from '../offline/queued-context';
import type { SyncEngine } from '../offline/sync';
import { useLastTap } from './use-last-tap';

export type ExchangeSide = 'red' | 'blue';
export type NoExchangeReason = 'out_of_bounds' | 'simultaneous_stop' | 'no_valid_hit' | 'other';

interface PendingExchange {
  type: 'clean' | 'afterblow' | 'double' | 'no_exchange';
  firstStrikerColor?: ExchangeSide;
  firstStrikeValue?: number;
  afterblowValue?: number;
  firstStrikeTarget?: string;
  afterblowTarget?: string;
  noExchangeReason?: NoExchangeReason;
}

export interface UseScoringSubmitArgs {
  matchId: string;
  nextSequence: number;
  /** Clock active ms at submission time — recorded BE-side per exchange. */
  clockTimeMs: number | null;
  /** The bout in words, queued with each hit and card so a held one can be named (ruling 243). */
  bout: BoutNames;
  /** The round open on the pad: each hit and card is queued with it (`OutboxEntry.round`). */
  round: number;
  /** The bout's team on each corner: the store reads who is on for each at the tap (`enqueue`). */
  sides: BoutSides;
  /** Durable-sync engine. Exchanges are written to the IndexedDB outbox and POSTed
   *  by the engine (online → immediate; offline → queued until reconnect). */
  syncEngine?: SyncEngine | null;
  onExchangeRecorded?: (exchangeId?: string) => void;
}

export interface UseScoringSubmitResult {
  /** Handed on to the card column, which queues its own rows. */
  bout: BoutNames;
  /** Handed on the same way. */
  round: number;
  submitting: boolean;
  /** The last press could not be written on the tablet. Cleared by the next press that is. */
  notSaved: boolean;
  submitClean: (side: ExchangeSide, btn: CleanButton) => void;
  submitAfterblow: (side: ExchangeSide, btn: AfterblowButton) => void;
  submitDouble: () => void;
  submitNoExchange: (reason: NoExchangeReason) => void;
}

/**
 * Shared scoring submission logic, extracted from ScoringPad so that
 * the new per-side ScoringColumn + the centre-column Double/No-exchange
 * buttons can all share one submit pipeline and one sequence/clock
 * timestamp.
 */
export function useScoringSubmit({
  matchId,
  nextSequence,
  clockTimeMs,
  bout,
  round,
  sides,
  syncEngine,
  onExchangeRecorded,
}: UseScoringSubmitArgs): UseScoringSubmitResult {
  const [submitting, setSubmitting] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const sequenceRef = useRef(nextSequence);
  const lastTap = useLastTap();

  useEffect(() => {
    sequenceRef.current = nextSequence;
  }, [nextSequence]);

  const submit = useCallback(
    async (exchange: PendingExchange) => {
      // The button, or the D key, tapped twice by nerves: one hit.
      // The round is part of it: +2 closes round 1, and +2 opens round 2.
      const press = JSON.stringify([round, exchange]);
      if (lastTap.isDouble(press)) return;
      lastTap.took(press);
      setSubmitting(true);
      // Durable-first: write to the IndexedDB outbox, then let the SyncEngine POST
      // it. Online it syncs immediately; offline it stays queued and drains on
      // reconnect. clientUuid makes the POST idempotent (a re-drain answers the saved row).
      // The press does not wait for the send (ruling 316): the buttons come back
      // once the hit is on the tablet, whatever the queue or the wifi is doing.
      const written = await writeHit(
        async () => {
          await enqueue({
            clientUuid: crypto.randomUUID(),
            matchId,
            sequence: sequenceRef.current,
            occurredAt: new Date().toISOString(),
            clockTimeMs,
            sides,
            bout,
            round,
            ...exchange,
          });
        },
        syncEngine,
        onExchangeRecorded,
      );
      // The official feels that the hit is on the tablet, eyes on the fighters.
      if (written === 'saved') tapCue();
      // Nothing was written, and the pad says "Tap it again": that tap must count.
      else lastTap.forget();
      // The one writer: the alert stays until a press is written.
      setNotSaved(written === 'not_saved');
      setSubmitting(false);
    },
    [matchId, clockTimeMs, sides, bout, round, syncEngine, onExchangeRecorded, lastTap],
  );

  const submitClean = useCallback(
    (side: ExchangeSide, btn: CleanButton) => {
      void submit({
        type: 'clean',
        firstStrikerColor: side,
        firstStrikeValue: btn.value,
        ...(btn.label ? { firstStrikeTarget: btn.label } : {}),
      });
    },
    [submit],
  );

  const submitAfterblow = useCallback(
    (side: ExchangeSide, btn: AfterblowButton) => {
      // Send the RAW button values. The server applies the tournament's
      // afterblow mode when deriving scores (deductive nets the afterblow
      // against the attacker); storing raw preserves blow fidelity for stats.
      void submit({
        type: 'afterblow',
        firstStrikerColor: side,
        firstStrikeValue: btn.attackerPts,
        afterblowValue: btn.defenderPts,
        ...(btn.label ? { firstStrikeTarget: btn.label } : {}),
        ...(btn.defenderLabel ? { afterblowTarget: btn.defenderLabel } : {}),
      });
    },
    [submit],
  );

  const submitDouble = useCallback(() => {
    void submit({ type: 'double' });
  }, [submit]);

  const submitNoExchange = useCallback(
    (reason: NoExchangeReason) => {
      void submit({ type: 'no_exchange', noExchangeReason: reason });
    },
    [submit],
  );

  return {
    bout,
    round,
    submitting,
    notSaved,
    submitClean,
    submitAfterblow,
    submitDouble,
    submitNoExchange,
  };
}

/**
 * One press, written on the tablet. Only then is a send asked for and the
 * sequence moved on: a hit the tablet could not write is not counted, and the
 * screen says so. The store's own words (Dexie's, in English) go to the
 * console, never to the official.
 */
export async function writeHit(
  write: () => Promise<void>,
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined,
  onExchangeRecorded: (() => void) | undefined,
): Promise<'saved' | 'not_saved'> {
  try {
    await write();
  } catch (err) {
    console.error('[pad] a hit could not be written on the tablet', err);
    return 'not_saved';
  }
  syncEngine?.sendBehind();
  // Moves the sequence on. The engine says the new count, which shows the
  // hit as provisional; the server is read once, when the send has ended.
  onExchangeRecorded?.();
  return 'saved';
}
