/**
 * The swaps the official answered on this tablet (slice 3a, call 12; ruling 1235). Per bout, the
 * highest k answered per team and period, keyed as `swapDue` keys a swap
 * (`<teamId>:r<round>[:s<step>]`, `@myclash/types/team-swap`). A swap is due while its k is above
 * the answer; a missing key is 0.
 *
 * It lives in `reads` under a key of its own (`swap-answers/<matchId>`), beside the run mark
 * (`runs/<matchId>`): it is the tablet's own memory, never a read of the server. A swap, "Swap
 * done", "Not now" and a change of fighter confirmed while a swap is due all write it. The bout's
 * Start forgets it, in the press row's own transaction (`queuePress`, call 13); `forgetBout` too.
 */
import type { SwapAnswers, SwapDue } from '@myclash/types/team-swap';
import { db } from './db';

/** Where a bout's answers live in `reads`. */
export const swapAnswersKey = (matchId: string) => `swap-answers/${matchId}`;

/** The bout's answers; none before the first. */
export async function swapAnswersOf(matchId: string): Promise<SwapAnswers> {
  const read = await db.reads.get(swapAnswersKey(matchId));
  return (read?.body as SwapAnswers | undefined) ?? {};
}

/**
 * Answers swaps of a bout. THE RACE: two writers ("Swap done" and the window's "Not now") can land
 * in any order. Each key keeps the higher k, read and written in ONE `rw` transaction over
 * `reads`, so any order gives the same answers. Called inside a caller's transaction over `reads`
 * (`queueLineup`), it is part of that one.
 */
export function answerSwap(matchId: string, answers: readonly SwapDue[]): Promise<void> {
  return db.transaction('rw', db.reads, async () => {
    const body: Record<string, number> = { ...(await swapAnswersOf(matchId)) };
    for (const { key, k } of answers) body[key] = Math.max(body[key] ?? 0, k);
    await db.reads.put({ path: swapAnswersKey(matchId), body, fetchedAt: Date.now() });
  });
}
