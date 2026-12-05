'use client';

/**
 * The blind entry of a team bout's two Orders, and their reveal (slice 5, rulings 1252-1257;
 * Calls 9, 10, 14-16, 25, 35). Its steps: `first` (red's Order), `hidden` (one sentence: the
 * tablet goes to the other captain), `second` (the other team's Order), `reveal` (both, side by
 * side). `BlindOrderDialog` draws them; this reads and writes the tablet.
 *
 * What it knows comes from the tablet only: `draftState` (the step, and the first team's id, never
 * a name) and `ordersIn` (the pair this tablet follows). Never `match.orders` (Call 25). No name
 * nor Slot row of the first Order is held in React state: the entry's list lives in the step's
 * own component, which unmounts at the first Confirm, and the draft is read back only inside the
 * second Confirm's transaction (`queuePair`, Call 15).
 *
 * Read again at the first draw and whenever the screen reads the bout again (`match`); what such
 * a read does to the step on screen is `afterRead`'s (`blind-steps.ts`). A draft whose team is
 * no longer one of the bout's (a re-fill since, a side cleared included) goes unread
 * (`dropDraft`), and the entry starts again at red.
 *
 * Race: a read that lands while a step writes (a Confirm, "Enter again") is dropped, by `acting`
 * and an epoch: the step's own answer decides what is shown, never a read that began before it.
 * Every read runs from an effect or a tap, never from a `liveQuery` (`draftState` writes). The
 * re-read on a new `match` sees the pair that read brought only because the bout page opens its
 * keep of it (`keepBout`) in the tick that hands the bout over, before this effect's transaction:
 * IndexedDB runs them in that order (closing review 2, M-4; the page's comment says how).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { DeclaredOrders } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import { boutNames } from '../lib/held-hit';
import {
  dropDraft,
  enterAgain,
  keepFirstOrder,
  markSkip,
  queuePair,
} from '../offline/orders-draft';
import type { SyncEngine } from '../offline/sync';
import {
  afterRead,
  blindSides,
  entryOf,
  readHeld,
  shownOf,
  sideOf,
  type AfterRead,
  type BlindSide,
  type EntryPlace,
  type Held,
  type Shown,
} from './blind-steps';
import { boutTeamIds } from './fighter-picker-taps';
import type { OrdersAsk } from './use-ask';

export type { BlindSide, BlindStep, EntryPlace, Shown } from './blind-steps';

type Translate = (key: string, values?: Record<string, string | number>) => string;

export interface BlindOrders {
  shown: Shown | null;
  /** The bout's two sides, red first (the reveal's two lists). */
  sides: BlindSide[];
  /** The step's team: red on `first`, the team not hidden on `hidden` and `second`. */
  side: BlindSide | null;
  /** Opened by the Start: "Start without orders" and the reveal's "Start" are offered. */
  byStart: boolean;
  busy: boolean;
  /** A draft or a pair is on this tablet: the button says "Orders". */
  begun: boolean;
  /** The pair this tablet follows, at the last read. */
  pair: DeclaredOrders | null;
  open: (ask?: OrdersAsk) => void;
  close: () => void;
  confirm: (places: readonly EntryPlace[]) => Promise<void>;
  next: () => void;
  enterAgain: () => Promise<void>;
  startWithout: () => Promise<void>;
  start: () => Promise<void>;
}

interface BlindArgs {
  match: MatchInfo;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
  setError: (message: string | null) => void;
  t: Translate;
}

/** The step on screen, kept in a ref as it is set: a read that lands asks it, not a render. */
function useShown() {
  const [shown, setShown] = useState<Shown | null>(null);
  const now = useRef<Shown | null>(null);
  const show = useCallback((next: Shown | null) => {
    now.current = next;
    setShown(next);
  }, []);
  return { shown, show, now };
}

/** A step's writes, then its answer, one at a time: a read that began before it is dropped. */
function useAct(failed: (err: unknown) => void) {
  const [busy, setBusy] = useState(false);
  const acting = useRef(false);
  const epoch = useRef(0);
  const act = useCallback(
    async (write: () => Promise<void>) => {
      if (acting.current) return;
      acting.current = true;
      epoch.current += 1;
      setBusy(true);
      try {
        await write();
      } catch (err) {
        failed(err);
      } finally {
        epoch.current += 1;
        acting.current = false;
        setBusy(false);
      }
    },
    [failed],
  );
  return { act, busy, acting, epoch };
}

/**
 * What a read does to the step on screen (`afterRead`'s answer): the draft goes unread, the step
 * changes, the words are said. The one path of a later read (`useReread`) and of a step's own read
 * after its writes (`reshow`; closing review 2, M-1).
 */
async function landRead(
  matchId: string,
  after: AfterRead,
  set: {
    show: (next: Shown | null) => void;
    setError: (message: string | null) => void;
    t: Translate;
  },
): Promise<void> {
  if (after.drop) await dropDraft(matchId);
  set.show(after.next);
  if (after.words) set.setError(set.t('pad.blind.elsewhere'));
}

/**
 * The first draw, and each read of the bout (`match`): what the tablet holds now, and what it
 * does to the step on screen (`afterRead`). A read that a step's writes overtook is dropped
 * (`acting`, `epoch`). Only a bout with a team is read (T11 review M-5; a side cleared still
 * drops its draft): a bout of Fighters opens no transaction. Nobody tapped, so a failure says
 * nothing on the screen; its line names the bout only.
 */
function useReread(
  match: MatchInfo,
  refs: {
    acting: { current: boolean };
    epoch: { current: number };
    now: { current: Shown | null };
  },
  set: {
    show: (next: Shown | null) => void;
    setHeld: (held: Held | null) => void;
    setError: (message: string | null) => void;
    t: Translate;
  },
) {
  const { acting, epoch, now } = refs;
  const { show, setHeld, setError, t } = set;
  useEffect(() => {
    if (acting.current) return;
    // No team (both sides cleared, or a bout of Fighters): no pair can be followed. Nothing is
    // read, the button forgets the pair, and an open dialog closes (fix-wave 1 M5). Named: the
    // draft stays until a read with a team, or `forgetBout`.
    if (boutTeamIds(match).length === 0) {
      setHeld(null);
      if (now.current) show(null);
      return;
    }
    const began = epoch.current;
    readHeld(match)
      .then(async (read) => {
        if (acting.current || began !== epoch.current) return;
        setHeld(read);
        const after = afterRead(now.current, match, read);
        if (after) await landRead(match.id, after, { show, setError, t });
      })
      .catch((err: unknown) =>
        console.error(
          `[orders] the orders of bout ${match.id} could not be read on the tablet`,
          err,
        ),
      );
  }, [match, acting, epoch, now, show, setHeld, setError, t]);
}

/**
 * A step's own read: what it shows next, and what the button says. The step its writes replace
 * (`replaced`) meets the read as a later read's step would (`afterRead`): a pair found during an
 * entry closes it with the words, and the draft goes. With none, or nothing to do: `shownOf`.
 */
function useReshow(
  match: MatchInfo,
  set: {
    show: (next: Shown | null) => void;
    setHeld: (held: Held) => void;
    setError: (message: string | null) => void;
    t: Translate;
  },
) {
  const { show, setHeld, setError, t } = set;
  return useCallback(
    async (replaced: Shown | null = null) => {
      const read = await readHeld(match);
      setHeld(read);
      const after = afterRead(replaced, match, read);
      const shownNext = { next: shownOf(match, read), words: false, drop: false };
      await landRead(match.id, after ?? shownNext, { show, setError, t });
    },
    [match, show, setHeld, setError, t],
  );
}

export function useBlindOrders(args: BlindArgs): BlindOrders {
  const { match, syncEngine, setError, t } = args;
  const { shown, show, now } = useShown();
  const [held, setHeld] = useState<Held | null>(null);
  const [ask, setAsk] = useState<OrdersAsk | null>(null);
  // The console line names the bout only (Call 22): never a team, a name or a row.
  const failed = useCallback(
    (err: unknown) => {
      console.error(`[orders] the orders of bout ${match.id} could not be read or written`, err);
      setError(t('scoring.lice.hitNotSaved'));
    },
    [match.id, setError, t],
  );
  const { act, busy, acting, epoch } = useAct(failed);
  useReread(match, { acting, epoch, now }, { show, setHeld, setError, t });
  const reshow = useReshow(match, { show, setHeld, setError, t });

  const close = useCallback(() => {
    show(null);
    setAsk(null);
  }, [show]);
  const open = useCallback(
    (opener?: OrdersAsk) => {
      setAsk(opener ?? null);
      void act(reshow);
    },
    [act, reshow],
  );
  const ctx = { shown, ask, act, close, show, reshow, syncEngine };
  const steps = { ...useEntrySteps(match, ctx), ...useRevealSteps(match, ctx) };
  return {
    shown,
    sides: blindSides(match),
    side: sideOf(match, shown),
    byStart: ask !== null,
    busy,
    begun: held !== null && (held.pair !== null || held.draft.state !== 'none'),
    pair: held?.pair ?? null,
    open,
    close,
    ...steps,
  };
}

interface StepContext {
  shown: Shown | null;
  ask: OrdersAsk | null;
  act: (write: () => Promise<void>) => Promise<void>;
  close: () => void;
  show: (next: Shown | null) => void;
  reshow: (replaced?: Shown | null) => Promise<void>;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
}

/** The entry's taps: Confirm and "Next". */
function useEntrySteps(match: MatchInfo, ctx: StepContext) {
  const { shown, act, show, reshow, syncEngine } = ctx;
  // What follows is read from the store (Call 16): kept, or another tab's first Order ('taken'),
  // or the same team twice ('same_team'): the hidden step. Queued: the reveal of the pair this
  // tablet follows. Gone (another tab queued the pair): the pair the store holds. A pair the
  // server holds, found by red's read, closes the entry with its words (`afterRead`, as `first`);
  // one found in place of the pair just queued is shown with them (as the reveal of that pair).
  const confirm = useCallback(
    (places: readonly EntryPlace[]) =>
      act(async () => {
        const side = sideOf(match, shown);
        if (!shown || !side) return;
        const entry = entryOf(side, places);
        if (shown.step === 'first') {
          await keepFirstOrder(match.id, entry);
          return reshow(shown);
        }
        const queued = await queuePair(match.id, boutNames(match), entry);
        if (typeof queued === 'string') return reshow();
        syncEngine?.sendBehind();
        await reshow({ ...shown, step: 'reveal', pair: queued });
      }),
    [act, match, shown, reshow, syncEngine],
  );
  const next = useCallback(() => {
    if (shown?.step === 'hidden') show({ ...shown, step: 'second' });
  }, [shown, show]);
  return { confirm, next };
}

/** The taps that end the entry: "Enter again", "Start without orders" and "Start". */
function useRevealSteps(match: MatchInfo, ctx: StepContext) {
  const { shown, ask, act, close, reshow } = ctx;
  const again = useCallback(
    () =>
      act(async () => {
        if (!shown?.pair || !shown.again) return;
        await enterAgain(match.id, shown.pair);
        await reshow();
      }),
    [act, match.id, shown, reshow],
  );
  // "Start without orders" (Call 9): the mark, then today's question with the same press; this
  // dialog closes as it opens.
  const startWithout = useCallback(
    () =>
      act(async () => {
        if (!ask) return;
        await markSkip(match.id);
        await ask.askOpenly(match);
        close();
      }),
    [act, ask, match, close],
  );
  // The reveal's "Start": the dialog closes at the tap, as a press acts at once; the picker's
  // `startPair` holds the clock busy until place 1 and the press are written (Call 27). Place 1
  // comes from the pair the tablet follows at this tap, never the one this screen shows (I-1).
  const start = useCallback(async () => {
    if (!ask || shown?.step !== 'reveal') return;
    close();
    await ask.startPair(match);
  }, [ask, shown, close, match]);
  return { enterAgain: again, startWithout, start };
}
