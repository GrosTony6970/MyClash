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
   * under the picker's `pressing`.
   */
  startPair: (match: MatchInfo) => Promise<void>;
  /** "Start without orders": today's "Who starts?", opened by the picker, never by `askThen`. */
  askOpenly: (match: MatchInfo) => Promise<void>;
}

export interface AskArgs {
  match: MatchInfo;
  setError: (message: string | null) => void;
  t: Translate;
  /** The blind entry's opener (`useBlindOrders`' `open`). */
  openOrders: (ask: OrdersAsk) => void;
}

export function useAsk(
  args: AskArgs,
  pressing: boolean,
  picker: {
    open: (question: PickerQuestion, proceed: Proceed) => void;
    startPair: (proceed: Proceed, match: MatchInfo) => Promise<void>;
  },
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
    (proceed: Proceed): AskOpens => ({
      question: (question) => open(question, proceed),
      orders: (press) =>
        openOrders({
          proceed: press,
          startPair: (now) => startPair(press, now),
          askOpenly: async (now) =>
            failed(await askOpenlyThen(now, { kind: 'start' }, press, (q) => open(q, press))),
        }),
      pair: () => startPair(proceed, match),
    }),
    [match, open, openOrders, startPair, failed],
  );
  return useCallback(
    async (occasion: AskOccasion, proceed: Proceed) => {
      if (busy.current || pressing) return;
      busy.current = true;
      try {
        failed(await askThen(match, occasion, proceed, opensFor(proceed)));
      } finally {
        busy.current = false;
      }
    },
    [match, pressing, opensFor, failed],
  );
}
