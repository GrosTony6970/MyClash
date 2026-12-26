'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiRequest } from '@myclash/api-client';
import type { ScheduleChangeAnswer, ScheduleChanges, ScheduleChangeSummary } from '@myclash/types';
import { mutateSchedule } from './schedule-mutations';

/**
 * Undo and Redo of the schedule board (rulings 1860 to 1863).
 *
 * The server keeps the history: it knows the bouts that made room for a dropped one, and the browser
 * forgot them. This hook reads which change each button acts on, after every write of the board, and
 * sends one request with its id. The buttons, the keyboard and the message after a removal are three
 * doors to the same request.
 *
 * THE RACE, named: Ctrl+Z while a write is still out. The change it is meant for is not on the list yet,
 * so the press waits for that write and for the read after it (ruled 2026-10-15). It never undoes the
 * change before it. A write that is refused leaves nothing to undo, and the press goes with it. So do
 * the presses that are left when the list is empty: kept, they would undo the changes made after them.
 */

const NOTHING: ScheduleChanges = { undo: null, redo: null };
const MESSAGE_MS = 6000;

export type UndoButton = 'undo' | 'redo';

/** The line at the bottom of the board. */
export type UndoMessage =
  /** Something went away: the Undo that puts it back is one click from here. */
  | { kind: 'removed'; change: ScheduleChangeSummary }
  /** The button did not do all that it says. */
  | { kind: 'answer'; change: ScheduleChangeSummary; answer: ScheduleChangeAnswer }
  /** The buttons are off, and it is not because there is nothing to undo. */
  | { kind: 'unread' };

/** A press, and the change it names: none for a button, which acts on the last one. */
interface Press {
  button: UndoButton;
  change?: ScheduleChangeSummary;
}

/**
 * A write of the plan starts; the answer is called when it ends. True: the server took it, and a press
 * that waited acts on it. False: it was refused, or the board is about to be drawn again. The press goes.
 */
export type PlanWrite = () => (landed: boolean) => void;

export interface ScheduleUndo {
  /** What each button acts on, or null: the button is off. */
  changes: ScheduleChanges;
  message: UndoMessage | null;
  /**
   * Call when a write of the plan starts, on the board or in the planner, and the returned function when it is answered: whether the
   * server took it. The list is read again then.
   */
  started: PlanWrite;
  press: (button: UndoButton) => void;
  /** The button of the message: the change that the message names, whatever was done since. */
  pressMessage: () => void;
  dismissMessage: () => void;
}

const isRemoval = (change: ScheduleChangeSummary): boolean =>
  change.kind === 'delete_bar' || change.bouts === 'taken_off';

const notAsSaid = (answer: ScheduleChangeAnswer): boolean =>
  answer.answer !== 'done' || answer.kept.length > 0;

export function useScheduleUndo(args: {
  apiUrl: string;
  eventId: string;
  /** An archived Event: the server refuses every write, so both buttons are off. */
  readOnly: boolean;
  /** Sends one write of the board, and says a refusal: `useScheduleWrites`. */
  commit: (run: () => Promise<unknown>) => Promise<boolean>;
  /** The plan went to another place: read the board again, and show it there. */
  onMoved: (goesTo: ScheduleChangeSummary['goesTo']) => void;
}): ScheduleUndo {
  const { apiUrl, eventId, readOnly, commit, onMoved } = args;
  const [list, setList] = useState<ScheduleChanges>(NOTHING);
  const [message, setMessage] = useState<UndoMessage | null>(null);
  const path = `/api/v1/events/${eventId}/schedule/changes`;

  // The keyboard handler is bound once, and a press can wait: both read the last render from here.
  const latest = useRef({ list, commit, onMoved, readOnly });
  // eslint-disable-next-line react-hooks/refs -- render-time mirror for the once-bound keyboard handler
  latest.current = { list, commit, onMoved, readOnly };

  const out = useRef(0);
  const waiting = useRef<Press[]>([]);
  const reads = useRef(0);
  const pressing = useRef(false);

  /** Reads the list. `offer`: a removal that is new on it is said, with its Undo. */
  const read = useCallback(
    async (offer: boolean, signal?: AbortSignal): Promise<void> => {
      const mine = ++reads.current;
      const r = await apiRequest<ScheduleChanges>(apiUrl, path, signal ? { signal } : {});
      // A later read is on its way, or has answered already.
      if (mine !== reads.current || signal?.aborted) return;
      if (!r.ok) {
        latest.current = { ...latest.current, list: NOTHING };
        setList(NOTHING);
        // An archived Event has no Undo to miss.
        if (!latest.current.readOnly) setMessage({ kind: 'unread' });
        return;
      }
      const { undo } = r.data;
      const isNew = undo !== null && undo.id !== latest.current.list.undo?.id;
      latest.current = { ...latest.current, list: r.data };
      setList(r.data);
      if (offer && isNew && isRemoval(undo)) setMessage({ kind: 'removed', change: undo });
    },
    [apiUrl, path],
  );

  useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the first read of the list
    void read(false, controller.signal);
    return () => {
      controller.abort();
      // The board is drawn again after a Generate: a press of the old one is not for the new one.
      waiting.current = [];
    };
  }, [read]);

  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(null), MESSAGE_MS);
    return () => window.clearTimeout(timer);
  }, [message]);

  const send = useCallback(
    async ({ button, change = latest.current.list[button] ?? undefined }: Press) => {
      if (!change || latest.current.readOnly) {
        waiting.current = [];
        return;
      }
      let answer: ScheduleChangeAnswer | null = null;
      pressing.current = true;
      setMessage(null);
      const landed = await latest.current.commit(async () => {
        answer = await mutateSchedule<ScheduleChangeAnswer>(
          `${apiUrl}${path}/${change.id}/${button}`,
          { method: 'POST' },
        );
      });
      // Refused: the board says why, and has read itself again.
      if (!landed || !answer) return;
      if (notAsSaid(answer)) setMessage({ kind: 'answer', change, answer });
      latest.current.onMoved(change.goesTo);
    },
    [apiUrl, path],
  );

  const started = useCallback(() => {
    out.current += 1;
    const ofPress = pressing.current;
    pressing.current = false;
    return (landed: boolean): void => {
      if (!landed) waiting.current = [];
      void read(!ofPress).then(() => {
        out.current -= 1;
        const next = out.current === 0 ? waiting.current.shift() : undefined;
        if (next) void send(next);
      });
    };
  }, [read, send]);

  const ask = useCallback(
    (press: Press): void => {
      if (out.current > 0) waiting.current.push(press);
      else void send(press);
    },
    [send],
  );
  const press = useCallback((button: UndoButton): void => ask({ button }), [ask]);
  const pressMessage = useCallback((): void => {
    if (message?.kind === 'removed') ask({ button: 'undo', change: message.change });
  }, [ask, message]);
  const dismissMessage = useCallback((): void => setMessage(null), []);

  const changes = readOnly ? NOTHING : list;
  return useMemo(
    () => ({ changes, message, started, press, pressMessage, dismissMessage }),
    [changes, message, started, press, pressMessage, dismissMessage],
  );
}
