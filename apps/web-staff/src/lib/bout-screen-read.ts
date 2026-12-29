/**
 * One read of the bout for the bout screen (`app/matches/[matchId]/page.tsx`): the server's
 * answer, the tablet's copy, and what each does to the screen and to the copy.
 *
 * The bout is read by `readBout`. Each good read is kept on the tablet, and a read that finds no
 * network opens that copy (`src/offline/kept-bout.ts`).
 */
import type { SetStateAction } from 'react';
import { forgetBout, keepBout, keptBout, type KeptBout } from '../offline/kept-bout';
import { unsentStarts } from '../offline/press-queue';
import { nextShown, readBout, type BoutRead, type ShownBout } from './bout-read';

/** The screen one read answers to. */
export interface BoutScreen {
  /** The screen is gone (unmounted). */
  left: () => boolean;
  /** No later read's answer was shown. */
  noLaterShown: () => boolean;
  /** This answer takes the screen: false when a later read's answer was shown. */
  isNewestAnswer: () => boolean;
  /**
   * This read was asked before the last press of the bout's presentation was answered: it may hold
   * the step from before the press. The rest of its answer still counts, a Start the server took
   * among it, so the step alone is left out of it (`withHeldMembers` keeps the held one).
   */
  olderThanPress: () => boolean;
  setShown: (next: SetStateAction<ShownBout | null>) => void;
  setUnreachable: (unreachable: boolean) => void;
  setLoading: (loading: boolean) => void;
}

export async function readBoutOntoScreen(
  apiUrl: string,
  matchId: string,
  screen: BoutScreen,
): Promise<void> {
  // A copy is as old as its ask: the read of the whole piste keeps this
  // bout too, and the answer of the later ask stays (`keepBoutsAskedAt`).
  const askedAt = Date.now();
  // Before the read: a Start leaves the queue only once the server took it, so a bout whose
  // Start waits now is answered `scheduled` and keeps the rules it started under
  // (`withHeldRules`). A store that fails costs that rule, never the bout.
  const waiting = await unsentStarts().catch(() => new Map<string, string>());
  const startedUnder = waiting.get(matchId);
  const answer = await readBout(apiUrl, matchId);
  const held = await keptBout(matchId).catch(() => null);
  // The race: the screen left while the bout was read (a session that ended goes to the sign-in
  // screen, ruling 1051). Its answer is nobody's: it shows nothing, keeps nothing, forgets nothing.
  if (screen.left()) return;
  if (answer.kind === 'unreachable' || answer.kind === 'failed') showTabletCopy(screen, held);
  else showAnswer(screen, matchId, besidePress(answer, screen), { held, startedUnder, askedAt });
}

/** The answer of a read older than the last press of the presentation: all of it but the step. */
function besidePress<Answer extends BoutRead>(answer: Answer, screen: BoutScreen): Answer {
  if (answer.kind !== 'bout' || !screen.olderThanPress()) return answer;
  return { ...answer, match: { ...answer.match, presentationStep: undefined } };
}

/**
 * No answer about the bout: no network, or a server that failed (a 500 while the API restarts, a
 * refused caller). Nothing is known, so the bout on screen stays, and it is asked for again. A fault read
 * as "gone" took the score, the clock and the buttons away in the middle of a bout.
 *
 * UNREACHABLE is marked, not only skipped, and it does not ask `isNewestAnswer`: that would drop
 * an earlier good answer still on its way. With no bout on screen the tablet's copy opens, if it
 * holds one. The race: the copy is read from the tablet's store, which answers late, and the
 * server's answer to a LATER read may land first. So the copy is set only while the screen holds
 * no bout, and never after a later read's answer was shown: that answer may be "this bout is gone".
 */
function showTabletCopy(screen: BoutScreen, held: KeptBout | null): void {
  screen.setUnreachable(true);
  if (held && screen.noLaterShown()) {
    screen.setShown((now) => now ?? { ...held, rulesChanged: false });
  }
  screen.setLoading(false);
}

function showAnswer(
  screen: BoutScreen,
  matchId: string,
  answer: Exclude<BoutRead, { kind: 'unreachable' | 'failed' }>,
  read: { held: KeptBout | null; startedUnder: string | undefined; askedAt: number },
): void {
  // A screen that holds no bout yet holds back with the tablet's copy: its members for a side
  // the answer could not read, and its rules only while a Start waits (a first open races its
  // own Start), as one that holds the bout does with its own.
  const copy = read.held?.match ?? null;
  const kept = read.startedUnder ? copy : null;
  // The server answered: whatever the order of the answers, it is in reach.
  screen.setUnreachable(false);
  screen.setLoading(false);
  if (!screen.isNewestAnswer()) return;
  // Only a bout the server says is GONE leaves the screen, and loses its copy.
  if (answer.kind === 'gone') {
    screen.setShown(null);
    void forgetBout(matchId).catch(() => undefined);
    return;
  }
  // An answer without the bout's rules keeps the rules on screen, and so does a `scheduled`
  // one while its Start waits; another copy than the screen showed raises the notice
  // (`nextShown`).
  screen.setShown((now) => nextShown(now, answer.match, read.startedUnder, kept, copy));
  // Kept for the next read that finds no network. A store that refuses the
  // write costs that convenience only. A bout read without its names (the
  // summary did not land) does not replace a copy that has them.
  // The race (slice 5): the blind entry's re-read of this bout (`useBlindOrders`, an effect on
  // the bout `setShown` hands over) sees the pair this answer brings only because this write's
  // transaction on `reads` opens first, in this same tick: Dexie opens it in a microtask, React
  // runs the effect in a later task, and IndexedDB runs two `rw` transactions on one store in
  // the order they opened. An `await` between `setShown` and here lets the re-read see the old
  // pair: the "already entered" close and the reveal's refresh then lag one read.
  if (answer.labelled) {
    void keepBout(answer.match, read.askedAt, read.startedUnder).catch(() => undefined);
  }
}
