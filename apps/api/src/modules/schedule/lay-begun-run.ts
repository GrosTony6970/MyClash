import { heldPlaces, type HeldWindow } from './held-windows';
import { boutsBeforeRest, type LaidBout, type SizedRunBout } from './lay-run';

/**
 * Laying out a run that has begun, for the run window's save (ruling 1851): the bouts that have
 * started stay, and the ones that wait are laid around them, each on its own piste and in its order.
 *
 * With no typed length, each one moves by as much as the run's start did, and only a started bout in
 * the way, or the bout before it, pushes it further. With one (`typed`), each piste goes on from its
 * first bout that waits, moved by as much, at the new lengths with the sheet's gap and the Pool's
 * rest, whose place is counted over the whole queue, started bouts included. No bout goes before a
 * started one that it comes after: a run moved earlier stops there.
 *
 * Pure, like `lay-run.ts`, which lays a run that has not begun.
 */
export function layBegunRun(args: {
  waiting: readonly SizedRunBout[];
  started: readonly HeldWindow[];
  deltaMs: number;
  typed?: { gapMs: number; midRestMs: number };
}): LaidBout[] {
  const { gapMs, midRestMs } = args.typed ?? { gapMs: 0, midRestMs: 0 };
  const places = heldPlaces([], args.started, gapMs);
  const laid: LaidBout[] = [];
  for (const liceId of new Set(args.waiting.map((bout) => bout.liceId))) {
    // The piste's whole queue, in its order: `window` is set on a bout that has started.
    const queue = [
      ...args.waiting.map((bout) => ({ ...bout, window: undefined })),
      ...args.started.map((window) => ({ ...window, id: window.matchId, window })),
    ]
      .filter((bout) => bout.liceId === liceId)
      .sort((a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id));
    const restAfter = boutsBeforeRest(queue.length);
    let afterLaid = Number.NEGATIVE_INFINITY;
    let afterStarted = Number.NEGATIVE_INFINITY;
    for (const [i, bout] of queue.entries()) {
      const pauseMs = gapMs + (i + 1 === restAfter ? midRestMs : 0);
      if (bout.window) {
        afterStarted = bout.window.endMs + pauseMs;
        continue;
      }
      const lengthMs = bout.lengthMinutes * 60_000;
      // At a typed length the queue closes up behind the first bout laid.
      const closesUp = args.typed && afterLaid > Number.NEGATIVE_INFINITY;
      const moved = closesUp ? afterLaid : bout.startMs + args.deltaMs;
      const wanted = Math.max(moved, afterLaid, afterStarted);
      const atMs = places.firstFree(wanted, lengthMs, [liceId]);
      laid.push({ id: bout.id, liceId, scheduledAt: new Date(atMs).toISOString() });
      afterLaid = atMs + lengthMs + pauseMs;
    }
  }
  return laid;
}
