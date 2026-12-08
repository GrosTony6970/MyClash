'use client';

/**
 * The picker's tap at the Start, at "Start round N" and at "Change fighter" (slice 5, Calls 21,
 * 27, 35). The tap is busy from its first line (review pass 2, MINOR 1): a ref set before
 * `askThen`'s first read, cleared once `askThen` returns. `askThen` awaits a Start from the pair
 * (its reads, the place-1 writes and the press), so a second tap or Space press meanwhile asks
 * nothing and presses nothing: the first tap wins. A dialog that opens returns at once and frees
 * the tap, as before; from then on `pressing` (Confirm's writes) holds a second Start back.
 *
 * What the tap opens is the picker's (`open`, `startPair`) or the blind entry's (`openOrders`),
 * handed `OrdersAsk`: so the blind entry never needs the picker, nor the picker the blind entry.
 * `OrdersAsk` outlives the tap (the dialog holds it until its "Start" or "Start without orders"),
 * so the dialog hands it the bout as the screen reads it at that later tap, never the bout of the
 * Start's tap (T11 review I-1: a re-fill read in between asks and writes for the teams now).
 */
import { useCallback, useRef } from 'react';
import type { MatchInfo } from '../components/MatchView';
import type { PickerQuestion } from './fighter-picker-taps';
import {
  askOpenly as askOpenlyThen,
  askThen,
  type AskOccasion,
  type AskOpens,
  type Proceed,
} from './fighter-picker-taps';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** What the blind entry is handed at a Start (Calls 27, 35); `match` is the bout at its tap. */
export interface OrdersAsk {
  /** The Start's press. */
  proceed: Proceed;
  /**
   * The reveal's "Start": place 1 from the pair the tablet follows at this tap, then the press,
   * under the picker's `pressing`. On a duel bout, "Who fights?" on place 1.
   */
  startPair: (match: MatchInfo) => Promise<void>;
  /**
   * "Start without orders": today's "Who starts?" ("Who fights?" on a duel bout), opened by the
   * picker, never by `askThen`.
   */
  askOpenly: (match: MatchInfo) => Promise<void>;
}

export interface AskArgs {
  match: MatchInfo;
  setError: (message: string | null) => void;
  t: Translate;
  /** The blind entry's opener (`useBlindOrders`' `open`). */
  openOrders: (ask: OrdersAsk) => void;
}

/** The picker's two openers the tap hands on. */
interface PickerOpens {
  open: (question: PickerQuestion, proceed: Proceed) => void;
  startPair: (proceed: Proceed, match: MatchInfo) => Promise<void>;
}

/**
 * What the blind entry is handed for the Start's press `press`. On a duel bout (slice 6,
 * correction 6) the reveal's "Start" and "Start without orders" (ruling 1257) both ask "Who
 * fights?" for duel 1, on place 1 of the pair once there is one: never a Start from the pair in
 * silence. Any other bout: the reveal's "Start" is the Start from the pair, and "Start without
 * orders" asks "Who starts?".
 */
function ordersAskOf(
  occasion: AskOccasion,
  press: Proceed,
  { open, startPair }: PickerOpens,
  failed: (read: 'not_saved' | undefined) => void,
): OrdersAsk {
  const asked = occasion.kind === 'duel' ? occasion : ({ kind: 'start' } as const);
  const askOpenly = async (now: MatchInfo) => failed(await askOpenlyThen(now, asked, press, open));
  return {
    proceed: press,
    startPair: (now) => (occasion.kind === 'duel' ? askOpenly(now) : startPair(press, now)),
    askOpenly,
  };
}

export function useAsk(
  args: AskArgs,
  pressing: boolean,
  picker: PickerOpens,
): (occasion: AskOccasion, proceed: Proceed) => Promise<void> {
  const { match, setError, t, openOrders } = args;
  const { open, startPair } = picker;
  const busy = useRef(false);
  // The tap's own alert when the tablet cannot read: the same as a hit it cannot write.
  const failed = useCallback(
    (read: 'not_saved' | undefined) => {
      if (read === 'not_saved') setError(t('scoring.lice.hitNotSaved'));
    },
    [setError, t],
  );
  const opensFor = useCallback(
    (occasion: AskOccasion, proceed: Proceed): AskOpens => ({
      question: open,
      orders: (press) => openOrders(ordersAskOf(occasion, press, { open, startPair }, failed)),
      pair: () => startPair(proceed, match),
    }),
    [match, open, openOrders, startPair, failed],
  );
  return useCallback(
    async (occasion: AskOccasion, proceed: Proceed) => {
      if (busy.current || pressing) return;
      busy.current = true;
      try {
        failed(await askThen(match, occasion, proceed, opensFor(occasion, proceed)));
      } finally {
        busy.current = false;
      }
    },
    [match, pressing, opensFor, failed],
  );
}
