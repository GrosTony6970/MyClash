/**
 * The fighter picker's taps, with no React (slice 2b, calls 7 and 8; slice 3a, call 17): what a tap
 * reads on the tablet, and what Confirm, "Swap" and "Not now" write. `useFighterPicker` holds the
 * dialogs' state, calls these, and re-exports them. What is pure lives in `lib/fighter-picker.ts`;
 * these read and write the tablet's store (Dexie), so they work with no network.
 */
import type { MatchFormatConfig, SeriesPlan } from '@myclash/types';
import { orderOf, placeOneOf, type DeclaredOrders } from '@myclash/types/lineups';
import type { SwapCounters } from '@myclash/types/team-swap';
import type { MatchInfo } from '../components/MatchView';
import { blindApplies } from '../lib/blind-orders';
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
import { readLineupUnion, type UnionRow } from '../offline/kept-lineups';
import { queueLineup } from '../offline/lineup-queue';
import { readStandingRows, type LineupPick } from '../offline/lineup-turn';
import { dropDraft } from '../offline/orders-draft';
import { ordersIn } from '../offline/orders-store';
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
  const duel = 'duel' in occasion ? occasion.duel : null;
  return readStandingRows(match.id, boutTeamIds(match), duel).then(({ union, standing, orders }) =>
    questionOf(match, union, occasion, standing, orders),
  );
}

/**
 * The ordinary tap (Call 35): opens the question, or runs `proceed` at once when nothing is asked.
 * A tablet that cannot read who is on opens nothing and runs nothing: 'not_saved', as a hit it
 * cannot write. "Start without orders" reaches it straight, never through `askThen`, which would
 * open the blind entry again.
 */
export async function askOpenly(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
  proceed: Proceed,
  open: (question: WhoStartsQuestion, proceed: Proceed) => void,
): Promise<'not_saved' | undefined> {
  let question: WhoStartsQuestion | null;
  try {
    question = await questionFor(match, occasion);
  } catch (err) {
    console.error('[pad] who is on could not be read on the tablet', err);
    return 'not_saved';
  }
  if (question) open(question, proceed);
  else await proceed();
  return undefined;
}

/**
 * What a tap may open (Call 21): today's question; the blind entry of both Orders, handed the
 * press; or the Start from the pair this tablet holds, which the tap awaits (the press included).
 * That Start reads the pair again as it writes (`startFromOrders`): the write decides. The
 * question is handed the press its Confirm runs: the tap's, or the tap's behind a step of its own
 * (duel 1 from a pair drops "Start without orders" first, `askThen`).
 */
export interface AskOpens {
  question: (question: WhoStartsQuestion, proceed: Proceed) => void;
  orders: (proceed: Proceed) => void;
  pair: () => Promise<unknown>;
}

/**
 * The tap (slice 5, Calls 9, 21, 27). The Start of a bout, or of a round, whose two sides are named
 * reads the pair this tablet follows (`ordersIn`): with one, place 1 comes on, nobody is asked
 * (rulings 1256, 1306). With none, a blind Start asks both Orders (the round's asks as today: a
 * bout started without orders, rulings 1186, 1257). The pair is read whatever the switch says (a
 * pair can live with the switch off): with the switch off, or an old API with none, a Start finds
 * the pair or asks as today. Every other tap, an individual bout and one named side ask as today
 * (`askOpenly`), with no read of the pair.
 *
 * A duel bout (slice 6, correction 6) asks "Who fights?" at every duel's Start, a pair or not:
 * place 1 is its pre-choice there, never put on in silence. Only duel 1 with no pair opens the
 * blind entry, as the bout's Start does.
 */
export async function askThen(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
  proceed: Proceed,
  opens: AskOpens,
): Promise<'not_saved' | undefined> {
  const opening = occasion.kind === 'start' || (occasion.kind === 'duel' && occasion.duel === 1);
  let press = proceed;
  if ((opening || occasion.kind === 'round') && namedCorners(match).length === 2) {
    let pair: DeclaredOrders | null;
    try {
      pair = await ordersIn(match.id, boutTeamIds(match));
    } catch (err) {
      console.error(`[orders] the declared orders of bout ${match.id} could not be read`, err);
      return 'not_saved';
    }
    if (pair && occasion.kind !== 'duel') {
      await opens.pair();
      return undefined;
    }
    // Duel 1 from a pair: a pair clears "Start without orders" before the press (Call 9), as
    // `startFromOrders` does, so the Start queues no skip.
    if (pair) {
      press = async () => {
        await dropDraft(match.id);
        return proceed();
      };
    }
    if (!pair && opening && blindApplies(match)) {
      opens.orders(proceed);
      return undefined;
    }
  }
  return askOpenly(match, occasion, press, opens.question);
}

/** Each side's pick at place 1 of its Order (`placeOneOf`), red then blue; a side not listed none. */
function placeOnePicks(
  match: MatchInfo,
  union: readonly UnionRow[],
  pair: DeclaredOrders,
): LineupPick[] {
  const bout = boutNames(match);
  const sides = [
    { teamId: match.redTeamId, team: match.redTeam, teamName: bout.red },
    { teamId: match.blueTeamId, team: match.blueTeam, teamName: bout.blue },
  ];
  return sides.flatMap(({ teamId, team, teamName }) => {
    const order = teamId ? orderOf(pair, teamId) : null;
    if (!teamId || !order || !team || team === 'unknown') return [];
    const { position, teamSlotId } = placeOneOf(team, union, teamId, order);
    const name = team.members.find((member) => member.teamSlotId === teamSlotId)?.name ?? null;
    return [{ teamId, teamName, position, teamSlotId, name }];
  });
}

/**
 * The Start, or a round's Start, from the pair (Call 27): the draft goes (a pair clears "Start
 * without orders", Call 9), each side's place 1 is written as Confirm writes a pick (nothing when
 * that Fighter is on already), then `proceed`, so the queue holds the line-ups before the press. A
 * store that refuses presses nothing: 'not_saved'. The one writer of place 1: the hook runs it
 * under `pressing`, from the tap and from the reveal's "Start" alike.
 *
 * The pair is the one this tablet follows as it writes (`ordersIn`, read here), never one a
 * screen showed earlier (T11 review I-1): a pair the server refused since, with another tablet's
 * kept in its place, never puts Fighters on (ruling 1255). With no pair left (a re-fill voided it,
 * or another tab's "Enter again"), nothing is written or pressed: 'none', and the line names the
 * bout only; the next Start asks again.
 */
export async function startFromOrders(
  match: MatchInfo,
  proceed: Proceed,
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined,
): Promise<'saved' | 'not_saved' | 'none'> {
  const bout = boutNames(match);
  const teamIds = boutTeamIds(match);
  let found = true;
  const written = await writeHit(
    async () => {
      const pair = await ordersIn(match.id, teamIds);
      if (!pair) {
        found = false;
        return;
      }
      await dropDraft(match.id);
      const union = await readLineupUnion(match.id);
      for (const pick of placeOnePicks(match, union, pair)) {
        await queueLineup({ matchId: match.id, bout, teamIds, pick });
      }
    },
    syncEngine,
    undefined,
  );
  if (written === 'saved' && !found) {
    console.error(`[orders] bout ${match.id} holds no declared pair at its Start: nothing pressed`);
    return 'none';
  }
  if (written === 'saved') await proceed();
  return written;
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

/** The pad's one plan of the bout and its open round at a tap (`series.round`). */
export interface RunningRound {
  plan: SeriesPlan;
  round: number;
}

/**
 * "Change fighter" for `corner`, carrying the swap due on that side at the tap, if any, and under
 * survivor the numbers used up, which its proposal skips. On a series of duels (`running`'s plan)
 * it is "Wrong Fighter" in the open duel (ruling 1309): a Reserve takes only a duel not started
 * (ruling 1243), and no swap is due on a duel bout (a swap rule beside duels is refused, T4), so
 * nothing is read. `running` is REQUIRED (null: no plan known, the swap tests of before slice 6),
 * so a caller that forgets it does not compile: it would ask a relay change on a duel bout.
 */
export async function changeOccasion(
  match: MatchInfo,
  tap: SwapTap | null,
  corner: PickerCorner,
  running: RunningRound | null,
): Promise<AskOccasion> {
  if (running?.plan.duels) {
    return { kind: 'wrong', corner, duel: running.round, rounds: running.plan.rounds };
  }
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
