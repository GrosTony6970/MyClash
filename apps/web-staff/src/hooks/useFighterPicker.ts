'use client';

/**
 * The pad's fighter picker (slice 2b, calls 7 and 8): "Who starts?" at the Start of a team bout and
 * at each "Start round N", and "Change fighter" at a halt. The list, the pre-choice and the pick
 * are pure (`lib/fighter-picker.ts`); this reads the tablet and writes.
 *
 * WHAT IS ASKED is read from the tablet at the tap (`readStandingRows`: the kept line-ups and the
 * queued changes, and each side without a change a pick now rewrites), never from the screen's
 * copy. What it shows of a Reserve's number is a preview.
 *
 * Race: the tablet's state can move between the question and Confirm. A queued hit is sent while
 * the dialog is open (filed in `synced`), or a list read brings another tablet's entry: a pick the
 * question read as a rewrite is then a new change. So the pick carries WHO was picked, never a
 * Reserve's number: the turn, the rewrite and the number are decided together in the one
 * transaction that writes the change (`queueLineup` → `turnFor`, call 5). A new change takes the
 * number of who is on at Confirm; the dialog's preview may then differ from what is written. So
 * with a declared pair kept or queued between them (slice 5): the write follows the pair the store
 * holds at Confirm (`ordersIn`, read in that transaction).
 *
 * Confirm writes the changes, then runs what was asked for (the Start, or the round press; nothing
 * for "Change fighter"), so the queue holds the line-up before the press. Cancel writes nothing.
 * All of it is the tablet's own store: it works with no network.
 *
 * "Swap due" at Resume (slice 3a, call 17; rulings 1227, 1283): what is due is read from the
 * tablet at the tap (Dexie wins over the screen's copy: never asked twice) and decided by the
 * light's own `swapDue`. "Swap" writes the changes with their answers (one transaction each,
 * `queueLineup`), then the Resume; "Not now" the answers, then the Resume; "Back" nothing. After
 * Confirm and "Not now", the REQUIRED `onAnswered` has the screen read the answers again.
 */
import { useCallback, useState } from 'react';
import type { MatchInfo } from '../components/MatchView';
import {
  isAnswered,
  isSwapQuestion,
  type PickerCorner,
  type SwapQuestion,
  type WhoStartsPicks,
  type WhoStartsQuestion,
} from '../lib/fighter-picker';
import type { SwapTap } from '../lib/swap-cue';
import type { SyncEngine } from '../offline/sync';
import {
  answerThen,
  askSwapThen,
  changeOccasion,
  notNowThen,
  startFromOrders,
  type AskOccasion,
  type PickerQuestion,
  type Proceed,
  type RunningRound,
} from './fighter-picker-taps';
import { useAsk, type OrdersAsk } from './use-ask';
import { lossAfter, type DuelLost } from './useDuelLost';

// The taps, with no React, live in `fighter-picker-taps.ts`; they are the picker's, so the picker
// gives them out too.
export {
  answerThen,
  askSwapThen,
  askThen,
  changeOccasion,
  notNowThen,
  questionFor,
} from './fighter-picker-taps';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** "Who starts?" and "Change fighter" (`WhoStartsDialog`). */
export interface FighterPicker {
  /** The question up; null while none is, or while the "Swap due" window is. */
  question: WhoStartsQuestion | null;
  picks: WhoStartsPicks;
  ready: boolean;
  /**
   * From Confirm (or "Not now") until what it writes is written (the line-ups, then the press):
   * the clock buttons stay busy, and a second Start or Resume asks nothing and presses nothing.
   */
  pressing: boolean;
  /** At the Start, or "Start round N": asks, or runs `proceed` at once. */
  ask: (occasion: AskOccasion, proceed: Proceed) => Promise<void>;
  /**
   * "Change fighter" for one side, at a halt (call 8): asks; Confirm writes the change only. On a
   * series of duels (`running`: the pad's plan and open round) it asks "Wrong Fighter" (B3).
   * `running` is required; null only where no plan is known (the hook's tests of before slice 6).
   */
  askChange: (corner: PickerCorner, running: RunningRound | null) => Promise<void>;
  pick: (corner: PickerCorner, key: string) => void;
  confirm: () => Promise<void>;
  /** Cancel, and the window's "Back": writes nothing and runs nothing. */
  cancel: () => void;
}

/** The picker with the "Swap due" window (slice 3a, call 17; `SwapDueDialog`). */
export interface SwapPicker extends FighterPicker {
  /** The window up; null otherwise. */
  swap: SwapQuestion | null;
  /** At Resume: opens "Swap due", or runs `proceed` at once when nothing is due. */
  askSwap: (proceed: Proceed) => Promise<void>;
  /** The window's "Not now": answers the swaps, keeps who is on, then runs `proceed`. */
  notNow: () => Promise<void>;
}

interface Asked {
  question: PickerQuestion;
  picks: WhoStartsPicks;
  proceed: Proceed;
}

interface PickerArgs {
  match: MatchInfo;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
  setError: (message: string | null) => void;
  t: Translate;
  /** `useSwapAnswers`' `reread`: called after Confirm and "Not now" have written (call 17). */
  onAnswered: () => void;
  /** The cue's numbers at the screen's last draw (`useSwapCue` keeps them), read at a tap. */
  swapTap: { readonly current: SwapTap | null };
  /** A blind Start's entry of both Orders (`useBlindOrders`' `open`; slice 5, Call 35). */
  openOrders: (ask: OrdersAsk) => void;
  /** "Duel lost: no Fighter" (`useDuelLost`): queued by Confirm after its press (`lossAfter`). */
  queueLoss: DuelLost['queueLoss'];
}

/**
 * Confirm and "Not now". The dialog closes at the tap, as a press acts at once; the writes follow.
 * `pressing` holds from the tap until they are written (closing C Minor 3): the Start stays busy.
 * Then the screen reads the answers again (`onAnswered`): the writes may have answered a swap.
 */
function useConfirm(asked: Asked | null, setAsked: (next: null) => void, args: PickerArgs) {
  const { match, syncEngine, setError, t, onAnswered, queueLoss } = args;
  const [pressing, setPressing] = useState(false);
  const settle = useCallback(
    async (write: () => Promise<string>, failed: string) => {
      setAsked(null);
      setError(null);
      setPressing(true);
      try {
        const written = await write();
        // A Start from the pair that finds none at the tap pressed nothing (`startFromOrders`'
        // 'none'): the same words, as the next tap asks again (FW1 M1; closing review 2, M-5).
        if (written === 'not_saved' || written === 'none') setError(t(failed));
      } finally {
        setPressing(false);
        onAnswered();
      }
    },
    [setAsked, setError, t, onAnswered],
  );
  const confirm = useCallback(async () => {
    if (!asked || !isAnswered(asked.question, asked.picks)) return;
    const { question, picks, proceed } = asked;
    // The rows, the press, then a "Duel lost: no Fighter" (B4): one queue order.
    const then = lossAfter(question, picks, proceed, queueLoss);
    const write = () => answerThen(match, question, picks, then, syncEngine);
    // A failed "Swap" has closed its window: "Tap it again" would point at nothing.
    await settle(
      write,
      isSwapQuestion(question) ? 'pad.swap.notSaved' : 'scoring.lice.hitNotSaved',
    );
  }, [asked, settle, match, syncEngine, queueLoss]);
  const notNow = useCallback(async () => {
    const swap = asked?.question;
    if (!asked || !swap || !isSwapQuestion(swap)) return;
    await settle(() => notNowThen(match, swap, asked.proceed), 'pad.swap.notSaved');
  }, [asked, settle, match]);
  // A Start from the declared pair (slice 5, Call 27): place 1 and the press, busy as Confirm is.
  // The pair is the one the tablet follows as it writes (`startFromOrders` reads it), for the bout
  // the tap names (the reveal's "Start" names the bout as the screen reads it then).
  const startPair = useCallback(
    (proceed: Proceed, now: MatchInfo) =>
      settle(() => startFromOrders(now, proceed, syncEngine), 'scoring.lice.hitNotSaved'),
    [settle, syncEngine],
  );
  return { confirm, notNow, startPair, pressing };
}

/**
 * The swap's two taps (call 17), reading the cue's numbers at the tap. Resume: as `ask`, a second
 * one while a Confirm writes does nothing. "Change fighter" carries the swap due on its side; a
 * store that cannot read the answers asks with none, and says so.
 */
function useSwapAsks(
  args: PickerArgs,
  picker: { ask: FighterPicker['ask']; open: (question: PickerQuestion, proceed: Proceed) => void },
  pressing: boolean,
) {
  const { match, setError, swapTap, t } = args;
  const { ask, open } = picker;
  const askSwap = useCallback(
    async (proceed: Proceed) => {
      if (pressing) return;
      const tap = swapTap.current;
      // The numbers are kept at each draw (`useSwapCue`'s layout effect, before the first paint),
      // so no real tap reaches this: it is unreachable after the first paint. If it ever fires,
      // a due swap is skipped, so it leaves a trace before the Resume.
      if (!tap) {
        console.error('[pad] Resume was tapped before the swap numbers were kept: nothing asked');
        await proceed();
        return;
      }
      const opened = (swap: SwapQuestion) => open(swap, proceed);
      const read = await askSwapThen(match, tap.matchFormat, tap.counters, proceed, opened);
      if (read === 'not_saved') setError(t('scoring.lice.hitNotSaved'));
    },
    [match, pressing, swapTap, open, setError, t],
  );
  // Nothing follows a change of fighter: the clock stays halted until the official resumes. On a
  // duel bout "Wrong Fighter" reads no swap (`changeOccasion`), so the catch is the relay's alone.
  const askChange = useCallback(
    async (corner: PickerCorner, running: RunningRound | null) => {
      const occasion = await changeOccasion(match, swapTap.current, corner, running).catch(
        (err) => {
          console.error('[pad] the swaps due could not be read on the tablet', err);
          return { kind: 'change', corner } as const;
        },
      );
      await ask(occasion, () => undefined);
    },
    [ask, match, swapTap],
  );
  return { askSwap, askChange };
}

/** The dialogs' state, owned by `MatchView`, shown by `WhoStartsDialog` and `SwapDueDialog`. */
export function useFighterPicker(args: PickerArgs): SwapPicker {
  const [asked, setAsked] = useState<Asked | null>(null);
  const { confirm, notNow, startPair, pressing } = useConfirm(asked, setAsked, args);

  const open = useCallback((question: PickerQuestion, proceed: Proceed) => {
    const picks = Object.fromEntries(question.sides.map((side) => [side.corner, side.chosen]));
    setAsked({ question, picks, proceed });
  }, []);

  // While a Confirm writes, a second Start (the Space key) would read the line-ups just written,
  // ask nothing and write a second Start the server refuses (closing C Minor 3): it does nothing.
  // The tap itself is busy from its first line (`useAsk`, slice 5).
  const ask = useAsk(args, pressing, { open, startPair });
  const { askSwap, askChange } = useSwapAsks(args, { ask, open }, pressing);

  const pick = useCallback((corner: PickerCorner, key: string) => {
    setAsked((now) => now && { ...now, picks: { ...now.picks, [corner]: key } });
  }, []);

  const cancel = useCallback(() => setAsked(null), []);

  const question = asked?.question ?? null;
  return {
    question: question && !isSwapQuestion(question) ? question : null,
    swap: question && isSwapQuestion(question) ? question : null,
    picks: asked?.picks ?? {},
    ready: asked !== null && isAnswered(asked.question, asked.picks),
    pressing,
    ask,
    askChange,
    askSwap,
    pick,
    confirm,
    notNow,
    cancel,
  };
}
