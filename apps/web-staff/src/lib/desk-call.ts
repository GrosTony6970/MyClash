import { heldTo } from './time-limit';

/** How long a desk waits for the answer to a press. */
const CALL_LIMIT_MS = 10_000;

/** The list of a big Event is heavy on a hall's wifi. */
export const LIST_LIMIT_MS = 20_000;

/**
 * The time was up with no answer. A write may have landed all the same, so nothing may say that it
 * was not saved: it can be pressed again (a gear check adds the same result once more, an arrival
 * and its undo change nothing the second time).
 */
export class NoAnswerInTime extends Error {}

/**
 * A request of a desk (check-in, gear, the scan lane), held to a time limit. A wifi that hangs, and
 * does not fail, held the row of a Fighter for ever. `failureFromError` reads the refusal as "could
 * not reach the server", which it is.
 */
export async function inTime<T>(
  ask: (init: { signal: AbortSignal }) => Promise<T>,
  ms: number = CALL_LIMIT_MS,
): Promise<T> {
  const answer = await heldTo(ms, async (signal) => ({ body: await ask({ signal }) }), null);
  if (!answer) throw new NoAnswerInTime(`no answer in ${ms} ms`);
  return answer.body;
}
