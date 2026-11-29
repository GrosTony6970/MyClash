'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { SidePeople } from '@myclash/types/team-view';
import { createRefetchGate, type RefetchGate } from './realtime-refetch-gate';
import { loadRefereeConflictInputs, type RefereeConflictInputsResult } from './schedule-reads';
import type { ScheduleMatch } from './schedule-types';

/**
 * The board's person list, kept fresh (ruling 1138): `GET /events/:id/referee-match-assignments`,
 * the one owner of that payload on the board. The person check reads its `sides` (by Person of the
 * Event); the referee half reads its `registrations` and `teamMembers` (by Global Person) from the
 * same answer, so a re-read refreshes both.
 *
 * The list goes stale while the board is open, and no realtime event carries a roster. Two
 * triggers, then:
 * - The bouts name a side the list does not hold (a bracket bout filled by its winner, a late
 *   Registration, a new team): read again, debounced, once per side. A side still missing from
 *   the answer of a read that STARTED after the side appeared stays unknown until the poll: the
 *   list names every side, an empty team too, so that is rare, and it never loops.
 * - The board's 30 s fallback poll (`reread`): a roster edit makes no new side. Never on each
 *   realtime event, which fires on every scored exchange.
 *
 * RACE: two reads in flight (a new side, then the poll). A sequence number: the last REQUEST
 * wins, and an older answer that lands after it is dropped, never put back over a newer list.
 *
 * A failed RE-read keeps the last good list: a re-read is not the first read. A refusal is held
 * only while no list has ever loaded. While the first read is out, `inputs` is null.
 */

/** Coalesces a burst of new sides (a whole bracket round filled at once) into one read. */
const NEW_SIDE_DEBOUNCE_MS = 1500;

export interface PersonSides {
  /**
   * Null while the first read is out; then the last good list, or the refusal while no list has
   * ever loaded.
   */
  inputs: RefereeConflictInputsResult | null;
  /** Read again now: the board's fallback poll. Stable. */
  reread: () => void;
}

/** The answer and the board it answers for, so a list is never shown for another Event. */
interface Held {
  source: string;
  result: RefereeConflictInputsResult;
}

export function usePersonSides(args: {
  apiUrl: string;
  eventId: string;
  matches: ReadonlyArray<Pick<ScheduleMatch, 'redSideId' | 'blueSideId'>>;
}): PersonSides {
  const { apiUrl, eventId, matches } = args;
  const source = `${apiUrl} ${eventId}`;
  const [held, setHeld] = useState<Held | null>(null);
  const inputs = held?.source === source ? held.result : null;

  const target = useRef({ apiUrl, eventId, source });
  const started = useRef(0); // Reads started so far: a read's number, and the newest one.
  const inFlight = useRef(new Set<AbortController>());
  const gate = useRef<RefetchGate | null>(null);

  const reread = useCallback((): void => {
    // A read now covers every side shown so far: a pending debounced one would only repeat it.
    gate.current?.cancel();
    const mine = ++started.current;
    const { apiUrl: url, eventId: id, source: from } = target.current;
    const controller = new AbortController();
    inFlight.current.add(controller);
    void loadRefereeConflictInputs(url, id, controller.signal).then((result) => {
      inFlight.current.delete(controller);
      // An older request: a newer one is out or has answered.
      if (mine !== started.current) return;
      // The board unmounted or moved to another Event: nobody is looking at this answer.
      if (!result.ok && result.failure?.kind === 'aborted') return;
      setHeld((prev) =>
        !result.ok && prev?.source === from && prev.result.ok ? prev : { source: from, result },
      );
    });
  }, []);

  useEffect(() => {
    target.current = { apiUrl, eventId, source };
    const reads = inFlight.current;
    // The ref, not its value: the gate is built on the first new side, after this setup.
    const debounced = gate;
    reread();
    return () => {
      debounced.current?.cancel();
      for (const controller of reads) controller.abort();
      reads.clear();
    };
  }, [apiUrl, eventId, source, reread]);

  useAskAgainForNewSides({ matches, inputs, reread, gate });
  return { inputs, reread };
}

/**
 * A side the bouts show and the list does not name: read again, debounced, once per side. Asked
 * when the side is first noted, so the read that follows starts after it appeared; a later
 * `matches` (a drag, a 30 s re-read) does not push that read back.
 */
function useAskAgainForNewSides(args: {
  matches: ReadonlyArray<Pick<ScheduleMatch, 'redSideId' | 'blueSideId'>>;
  inputs: RefereeConflictInputsResult | null;
  reread: () => void;
  gate: RefObject<RefetchGate | null>;
}): void {
  const { matches, inputs, reread, gate } = args;
  /** Every side the list did not name when the board showed it: each is asked about once. */
  const asked = useRef(new Set<string>());
  useEffect(() => {
    if (!inputs?.ok) return;
    if (!noteNewSides(matches, inputs.sides, asked.current)) return;
    gate.current ??= createRefetchGate({
      delayMs: NEW_SIDE_DEBOUNCE_MS,
      isBusy: () => false,
      refetch: reread,
      setTimer: (fn, ms) => window.setTimeout(fn, ms),
      clearTimer: (timer) => window.clearTimeout(timer),
    });
    gate.current.schedule();
  }, [matches, inputs, reread, gate]);
}

/**
 * Adds to `asked` each side the bouts show that `sides` does not name, and says whether one of
 * them is new there.
 */
function noteNewSides(
  matches: ReadonlyArray<Pick<ScheduleMatch, 'redSideId' | 'blueSideId'>>,
  sides: readonly SidePeople[],
  asked: Set<string>,
): boolean {
  const known = new Set(sides.map((side) => side.sideId));
  let added = false;
  for (const match of matches) {
    for (const key of [match.redSideId, match.blueSideId]) {
      if (!key || known.has(key) || asked.has(key)) continue;
      asked.add(key);
      added = true;
    }
  }
  return added;
}
