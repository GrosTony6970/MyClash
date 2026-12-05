/**
 * The fighter picker's taps, with no React (slice 2b, calls 7 and 8; slice 3a, call 17): what a tap
 * reads on the tablet, and what Confirm, "Swap" and "Not now" write. `useFighterPicker` holds the
 * dialogs' state, calls these, and re-exports them. What is pure lives in `lib/fighter-picker.ts`;
 * these read and write the tablet's store (Dexie), so they work with no network.
 */
import type { MatchFormatConfig } from '@myclash/types';
import type { SwapCounters } from '@myclash/types/team-swap';
import type { MatchInfo } from '../components/MatchView';
import {
  isAnswered,
  namedCorners,
  questionOf,
  swapQuestionOf,
  writesOf,
  type PickerCorner,
  type SwapOccasion,
  type SwapQuestion,
  type WhoStartsOccasion,
  type WhoStartsPicks,
  type WhoStartsQuestion,
} from '../lib/fighter-picker';
import { boutNames } from '../lib/held-hit';
import { dueSides, swapCorners, usedUpOf, type SwapDueSide, type SwapTap } from '../lib/swap-cue';
import { queueLineup } from '../offline/lineup-queue';
import { readStandingRows } from '../offline/lineup-turn';
import { answerSwap, swapAnswersOf } from '../offline/swap-answers';
import type { SyncEngine } from '../offline/sync';
import { writeHit } from './useScoringSubmit';

export type Proceed = () => Promise<unknown> | void;
/** What `ask` opens: every occasion but the swap, which `askSwap` opens in its own window. */
export type AskOccasion = Exclude<WhoStartsOccasion, SwapOccasion>;
/** A question the picker holds: "Who starts?" or "Change fighter", or the "Swap due" window. */
export type PickerQuestion = WhoStartsQuestion | SwapQuestion;

/**
 * The bout's two team ids now: the declared pair is used only when its two teams are these (slice
 * 5, Call 32), by the question and by the write alike. Never `match.orders` (Call 25).
 */
export const boutTeamIds = (match: MatchInfo): string[] =>
  [match.redTeamId, match.blueTeamId].filter((teamId): teamId is string => !!teamId);

/**
 * The question, read from the tablet at the tap. A bout with no named side reads nothing. Each
 * side's rows are read without the change a pick now rewrites (`readStandingRows`), so a
 * correction's leaving Fighter is the one on before the mistaken pick (ruling 1187), at "Change
 * fighter" and at "Who starts?" alike; with them, in the same read, the declared pair of the
 * bout's two teams (`ordersIn`), which "next" and a Reserve's number follow.
 */
export function questionFor(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
): Promise<WhoStartsQuestion | null> {
  if (namedCorners(match).length === 0) return Promise.resolve(null);
  return readStandingRows(match.id, boutTeamIds(match)).then(({ union, standing, orders }) =>
    questionOf(match, union, occasion, standing, orders),
  );
}

/**
 * The tap: opens the question, or runs `proceed` at once when nothing is asked. A tablet that
 * cannot read who is on opens nothing and runs nothing: 'not_saved', as a hit it cannot write.
 */
export async function askThen(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
  proceed: Proceed,
  open: (question: WhoStartsQuestion) => void,
): Promise<'not_saved' | undefined> {
  let question: WhoStartsQuestion | null;
  try {
    question = await questionFor(match, occasion);
  } catch (err) {
    console.error('[pad] who is on could not be read on the tablet', err);
    return 'not_saved';
  }
  if (question) open(question);
  else await proceed();
  return undefined;
}

/** The swaps due at the tap: the tablet's answers, read now. A Fighter's bout reads nothing. */
async function dueAtTap(
  match: MatchInfo,
  matchFormat: MatchFormatConfig,
  counters: SwapCounters,
): Promise<SwapDueSide[]> {
  const corners = swapCorners(match, matchFormat);
  if (corners.length === 0) return [];
  const answers = await swapAnswersOf(match.id);
  return dueSides(
    { matchId: match.id, matchFormat, corners, counts: counters, answers },
    counters.elapsedMs,
  );
}

/**
 * The "Swap due" window, read from the tablet at the tap; null when nothing is due. The named due
 * sides' lists come from `questionFor`, which answers null when no side is named: the window stands
 * on what is due, never on that null (two nameless sides are two lines).
 */
async function swapQuestionFor(
  match: MatchInfo,
  matchFormat: MatchFormatConfig,
  counters: SwapCounters,
): Promise<SwapQuestion | null> {
  const corners = await dueAtTap(match, matchFormat, counters);
  if (corners.length === 0) return null;
  const usedUp = usedUpOf(matchFormat, counters);
  const occasion: SwapOccasion = { kind: 'swap', corners, ...(usedUp && { usedUp }) };
  const listed = await questionFor(match, occasion);
  return swapQuestionOf(match, occasion, listed?.sides ?? []);
}

/**
 * Resume: opens "Swap due", or runs `proceed` at once when nothing is due. It takes the bout's
 * format, never a rule. A tablet that cannot read opens nothing and runs nothing: 'not_saved'.
 */
export async function askSwapThen(
  match: MatchInfo,
  matchFormat: MatchFormatConfig,
  counters: SwapCounters,
  proceed: Proceed,
  open: (swap: SwapQuestion) => void,
): Promise<'not_saved' | undefined> {
  let swap: SwapQuestion | null;
  try {
    swap = await swapQuestionFor(match, matchFormat, counters);
  } catch (err) {
    console.error('[pad] the swaps due could not be read on the tablet', err);
    return 'not_saved';
  }
  if (swap) open(swap);
  else await proceed();
  return undefined;
}

/**
 * "Change fighter" for `corner`, carrying the swap due on that side at the tap, if any, and under
 * survivor the numbers used up, which its proposal skips.
 */
export async function changeOccasion(
  match: MatchInfo,
  tap: SwapTap | null,
  corner: PickerCorner,
): Promise<AskOccasion> {
  const due = tap ? await dueAtTap(match, tap.matchFormat, tap.counters) : [];
  const answer = due.find(({ color }) => color === corner)?.due;
  const usedUp = tap && usedUpOf(tap.matchFormat, tap.counters);
  return { kind: 'change', corner, ...(answer && { answer }), ...(usedUp && { usedUp }) };
}

/**
 * Confirm, and the window's "Swap": the changes are written on the tablet (each turn decided as it
 * is written, each with the swap due on its side), then the swaps of the due sides with no list,
 * and only then `proceed`, so the queue holds the line-ups before the press. A side with no pick
 * writes nothing and proceeds with nothing; a store that refuses the write presses nothing either.
 */
export async function answerThen(
  match: MatchInfo,
  question: PickerQuestion,
  picks: WhoStartsPicks,
  proceed: Proceed,
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined,
): Promise<'saved' | 'not_saved' | 'unanswered'> {
  if (!isAnswered(question, picks)) return 'unanswered';
  const bout = boutNames(match);
  const { changes, answers } = writesOf(question, picks);
  const teamIds = boutTeamIds(match);
  const written = await writeHit(
    async () => {
      for (const change of changes) {
        await queueLineup({ matchId: match.id, bout, teamIds, ...change });
      }
      if (answers.length > 0) await answerSwap(match.id, answers);
    },
    syncEngine,
    undefined,
  );
  if (written === 'saved') await proceed();
  return written;
}

/** "Not now" (ruling 1283): the swaps are answered, who is on stays on, then `proceed`. */
export async function notNowThen(
  match: MatchInfo,
  swap: SwapQuestion,
  proceed: Proceed,
): Promise<'saved' | 'not_saved'> {
  try {
    await answerSwap(
      match.id,
      swap.occasion.corners.map((side) => side.due),
    );
  } catch (err) {
    console.error('[pad] the swap could not be noted on the tablet', err);
    return 'not_saved';
  }
  await proceed();
  return 'saved';
}
