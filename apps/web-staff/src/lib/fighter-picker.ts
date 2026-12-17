/**
 * The pad's fighter picker, pure (slice 2b, calls 7 and 8): the list a side shows, what it opens
 * on, and the pick each answer gives. "Who starts?" (rulings 1186, 1191, 1202) and "Change fighter"
 * (rulings 1188, 1204) share it. The hook that reads the tablet and writes is `useFighterPicker`.
 *
 *   - Only a side with a named member is asked. A side whose members are not known ('unknown', a
 *     first open whose summary failed) is a side with no named member known: not asked.
 *   - At the Start, a side that already has a line-up (kept or queued) is not asked; seat 1 is
 *     pre-chosen.
 *   - At "Start round N", every named side is asked, pre-filled with who is on now. A side with
 *     no line-up (a relay started on a pad of before 2b) opens empty, nothing pre-chosen, and
 *     Confirm waits for its pick (ruling 1202).
 *   - "Change fighter" asks its one side, on the next number (`proposedNext`, live members only).
 *     With nobody on, nothing is pre-chosen (ruling 1204).
 *   - A seat takes its own number. A Reserve keeps the first number she took in this Match for the
 *     rest of it, whoever she replaces and whatever is proposed (ruling 1282). A Reserve who has
 *     held no number yet takes the pre-chosen number at "Who starts?" (ruling 1191) and the leaving
 *     Fighter's number at "Change fighter"; number 1 with nobody on (ruling 1204). In both dialogs
 *     a pick that rewrites a mistaken change takes the number of who was on before it (ruling
 *     1187; at "Start round N": Ben put on at the halt, then Chloé picked, takes Anna's).
 *     "This Match" is the rows not voided: after a reset or a re-fill she starts fresh. That is the
 *     rule even when it leaves one number held by two persons' rows across the Match: Chloé took 1
 *     for Anna, Anna came back; Chloé, picked while Ben (2) is on, goes on as 1 again, not as
 *     Ben's 2.
 *   - With the team's declared Order (slice 5, call 11), "next" follows the Order's places, and a
 *     Reserve with no number yet takes the number the Order gives her before the leaving one's.
 *
 * The turn of each pick, a Reserve's number (`lib/reserve-number.ts`, the same rule this file
 * previews), and whether it is written at all (who is on already: nothing), are decided by the
 * queue in the transaction that writes it (`queueLineup`, call 5), never here.
 */
import {
  onPisteOf,
  orderOf,
  proposedFresh,
  type BoutTeam,
  type DeclaredOrders,
  type OnPiste,
  type TeamOrder,
} from '@myclash/types/lineups';
import { sideWeaponsOf, type SeatWeapons } from '@myclash/types/seat-weapons';
import type { SwapDue, UsedUp } from '@myclash/types/team-swap';
import { onPisteLabel } from '@myclash/ui/on-piste';
import type { MatchInfo } from '../components/MatchView';
import type { ClockStatus } from '../components/scoreboard-clock';
import type { UnionRow } from '../offline/kept-lineups';
import type { LineupPick } from '../offline/lineup-turn';
import { namedMembers } from './bout-read';
import { duelSideOf, lossAllowed, noFighterOf, wrongSideOf } from './duel-picker';
import { boutNames } from './held-hit';
import { declaredNumberOf, firstNumberOf, reserveNumberOf } from './reserve-number';
import type { SwapDueSide } from './swap-cue';

type Translate = Parameters<typeof onPisteLabel>[1];
export type PickerCorner = 'red' | 'blue';

/** One line of a side's list: a seat (its number, its holder or nobody) or a Reserve. */
export interface PickerEntry {
  key: string;
  /** The seat number; null for a Reserve. */
  seat: number | null;
  teamSlotId: string | null;
  name: string | null;
}

/** One side asked. */
export interface SideQuestion {
  corner: PickerCorner;
  teamId: string;
  teamName: string;
  entries: PickerEntry[];
  /**
   * The number a Reserve with no number yet takes here: the leaving one (who is on, or who was on
   * before a change the pick rewrites), or 1 with nobody. A preview: the queue decides.
   */
  number: number;
  /** The entry chosen when the dialog opens; null on a side that opens empty (rulings 1202, 1204). */
  chosen: string | null;
  /**
   * The number each Reserve goes on as whoever leaves, by her entry's key: the first she took in
   * this Match (ruling 1282), else the one the team's declared Order gives her (slice 5, call 11).
   */
  taken: Record<string, number>;
  /** By entry key, the duel a member fought: she cannot fight this one (ruling 1243). Duels only. */
  fought?: Record<string, number>;
  /** The weapon per number, only when it holds a label (slice 7c): shown, never read to decide. */
  weapons?: readonly (string | null)[];
}

/** "Swap due" at Resume (slice 3a, call 17): each side a swap is due on, with the swap it answers. */
export interface SwapOccasion {
  kind: 'swap';
  corners: readonly SwapDueSide[];
  /** Under survivor, the numbers used up (`usedUpOf`); absent when none is. */
  usedUp?: UsedUp;
}

/**
 * Why the picker asks. "Change fighter" opened while a swap is due on its side carries that swap
 * (`answer`): its Confirm answers it. Opened with nothing due it answers nothing (a manual change
 * never moves the next swap). Under survivor it carries the numbers used up (`usedUp`).
 * On a duel bout it is "Wrong Fighter" (`wrong`) in the open duel (ruling 1309; `wrongSideOf`).
 */
export type WhoStartsOccasion =
  | { kind: 'start' }
  | { kind: 'round'; round: number }
  | { kind: 'duel'; duel: number; rounds: number; levelEnd?: true }
  | { kind: 'change'; corner: PickerCorner; answer?: SwapDue; usedUp?: UsedUp }
  | { kind: 'wrong'; corner: PickerCorner; duel: number; rounds: number }
  | SwapOccasion;

export interface WhoStartsQuestion {
  occasion: WhoStartsOccasion;
  /** At least one side: a question with no side is none (`questionOf` gives null). */
  sides: [SideQuestion, ...SideQuestion[]];
}

/** The pick of each side asked, by its entry's key. */
export type WhoStartsPicks = Partial<Record<PickerCorner, string | null>>;

/** Seats 1..size (the holder, or nobody), then the Reserves (ruling 1136 order). */
export function pickerEntries(team: BoutTeam): PickerEntry[] {
  const seats = Array.from({ length: team.size }, (_, index) => {
    const holder = team.members.find((member) => member.position === index + 1);
    const seat = index + 1;
    return {
      key: `seat-${seat}`,
      seat,
      teamSlotId: holder?.teamSlotId ?? null,
      name: holder?.name ?? null,
    };
  });
  const reserves = team.members
    .filter((member) => member.position === null)
    .map(({ teamSlotId, name }) => ({
      key: `reserve-${teamSlotId}`,
      seat: null,
      teamSlotId,
      name,
    }));
  return [...seats, ...reserves];
}

/**
 * The entry's words: the Fighter's name, or "Fighter 3" for an empty seat (ruling 1179), from the
 * one owner of those words (`onPisteLabel`), so the list and the on-piste line say it alike.
 */
export function pickerEntryLabel(entry: PickerEntry, t: Translate): string {
  const { teamSlotId, name } = entry;
  return onPisteLabel({ position: entry.seat ?? 0, teamSlotId, name, removed: false }, t);
}

/** A Reserve's mark, with the number she goes on as (ruling 1191). */
export function reserveMark(number: number, t: Translate): string {
  return t('pad.whoStarts.reserveAs', { position: number });
}

/**
 * The number this entry goes on as, as the dialog shows it: its seat; for a Reserve, the first
 * number she took in this Match (ruling 1282), else the number the team's declared Order gives her
 * (slice 5, call 11), else the number a Reserve takes on this side. A
 * preview: the queue decides a Reserve's number as it writes (`turnFor`, the same rule).
 */
export function numberFor(side: SideQuestion, entry: PickerEntry): number {
  if (entry.seat !== null) return entry.seat;
  return side.taken[entry.key] ?? side.number;
}

/**
 * The number each Reserve of this team goes on as whoever leaves, by key: the first she took in this
 * Match (`firstNumberOf`, ruling 1282), else the one the team's Order gives her (slice 5, call 11).
 * In a duel, the write's own rule (`reserveNumberOf`, call 29), so the dialog shows what is written.
 */
function takenBy(
  entries: readonly PickerEntry[],
  union: readonly UnionRow[],
  teamId: string,
  order: TeamOrder | null,
  duel: { duel: number; rounds: number } | null,
): Record<string, number> {
  const taken: Record<string, number> = {};
  for (const { key, seat, teamSlotId } of entries) {
    if (seat !== null || teamSlotId === null) continue;
    const first = firstNumberOf(union, teamId, teamSlotId) ?? declaredNumberOf(order, teamSlotId);
    const number = duel ? reserveNumberOf(union, teamId, teamSlotId, order, duel) : first;
    if (number !== null) taken[key] = number;
  }
  return taken;
}

/**
 * What "Who starts?" opens on: who is on now; a Fighter no longer listed (removed since) gives the
 * seat of that number. With nobody: seat 1 at the Start, nothing at "Start round N" (ruling 1202).
 */
function preChosen(entries: PickerEntry[], on: OnPiste | null, occasion: WhoStartsOccasion) {
  if (on === null) return occasion.kind === 'start' ? 'seat-1' : null;
  const own = entries.find((entry) => on.teamSlotId !== null && entry.teamSlotId === on.teamSlotId);
  const key = own?.key ?? `seat-${on.position}`;
  return entries.some((entry) => entry.key === key) ? key : null;
}

/**
 * What "Change fighter" opens on (call 8): the proposed next Fighter. A Reserve with no number yet
 * takes the leaving Fighter's number. With nobody on, nothing is pre-chosen and a Reserve takes
 * number 1 (ruling 1204). `union` holds the rows the change stands on (`readStandingRows`): when
 * the pick rewrites a mistaken change, the leaving Fighter is the one on before it (ruling 1187).
 * Under survivor the proposal skips the numbers used up (`usedUp`, call 22; `proposedFresh`). With
 * the team's declared Order, the proposal follows it (slice 5, call 11).
 */
function proposal(
  team: BoutTeam,
  entries: PickerEntry[],
  union: readonly UnionRow[],
  teamId: string,
  usedUp: readonly number[],
  order: TeamOrder | null,
) {
  const on = onPisteOf(union, teamId);
  const next = proposedFresh(team, union, teamId, usedUp, order);
  if (on === null || next === null) return { chosen: null, number: on?.position ?? 1 };
  const entry = entries.find((one) =>
    next.teamSlotId === null
      ? one.key === `seat-${next.position}`
      : one.teamSlotId === next.teamSlotId,
  );
  return { chosen: entry?.key ?? null, number: on.position };
}

/** The sides that may be asked: a team with a named member known. */
function namedSides(match: MatchInfo) {
  const bout = boutNames(match);
  const sides = [
    { corner: 'red' as const, teamId: match.redTeamId, team: match.redTeam, teamName: bout.red },
    {
      corner: 'blue' as const,
      teamId: match.blueTeamId,
      team: match.blueTeam,
      teamName: bout.blue,
    },
  ];
  return sides.filter(
    (side): side is typeof side & { teamId: string; team: BoutTeam } =>
      !!side.teamId && namedMembers(side.team).length > 0,
  );
}

/** A side's labels, only when it holds one (Calls 65, 75): `sideWeaponsOf`, the bout's first. */
export function weaponsOf(match: MatchInfo, corner: PickerCorner): { weapons?: SeatWeapons } {
  // Through the one reader: the kept copy's body is not checked, so a damaged value gives none.
  const weapons = sideWeaponsOf(match, corner);
  return weapons.length > 0 ? { weapons } : {};
}

/** The corners a picker may ask: a team with a named member known ("Change fighter" shows there). */
export const namedCorners = (match: MatchInfo): PickerCorner[] =>
  namedSides(match).map((side) => side.corner);

/**
 * The question, from the tablet's union of line-ups; null when no side is asked. `standing` holds,
 * by team, the rows a pick made now stands on (`readStandingRows`; the union where absent): the
 * numbers and "Change fighter"'s proposal come from them, so a pick that rewrites a mistaken
 * change takes the number of the Fighter on before it (ruling 1187), in both dialogs. "Who
 * starts?" still pre-fills with who is on now, from the union. `orders` is the bout's declared pair
 * this tablet holds (slice 5, call 11; `ordersIn`; null: none): each side's proposal and its
 * Reserves' numbers follow its team's Order. Both REQUIRED, with no default: every caller says
 * which rows and which pair, so the compiler finds one that forgets the pair.
 */
export function questionOf(
  match: MatchInfo,
  union: readonly UnionRow[],
  occasion: WhoStartsOccasion,
  standing: Readonly<Record<string, readonly UnionRow[]>>,
  orders: DeclaredOrders | null,
): WhoStartsQuestion | null {
  const sides = namedSides(match).flatMap(({ corner, teamId, team, teamName }) => {
    const entries = pickerEntries(team);
    const before = standing[teamId] ?? union;
    const order = orderOf(orders, teamId);
    const duel = 'duel' in occasion ? occasion : null;
    const taken = takenBy(entries, before, teamId, order, duel);
    const side = { corner, teamId, teamName, entries, taken, ...weaponsOf(match, corner) };
    if (occasion.kind === 'wrong') return wrongSideOf(side, union, order, occasion);
    if (duel) return [duelSideOf(side, team, union, order, duel)];
    // "Swap due" asks each due side as "Change fighter" asks its one: on the next Fighter.
    if (occasion.kind === 'change' || occasion.kind === 'swap') {
      const asked =
        occasion.kind === 'change' ? [occasion.corner] : occasion.corners.map((due) => due.color);
      const usedUp = occasion.usedUp?.[corner] ?? [];
      return asked.includes(corner)
        ? [{ ...side, ...proposal(team, entries, before, teamId, usedUp, order) }]
        : [];
    }
    const on = onPisteOf(union, teamId);
    if (occasion.kind === 'start' && on !== null) return [];
    const number = onPisteOf(before, teamId)?.position ?? 1;
    return [{ ...side, chosen: preChosen(entries, on, occasion), number }];
  });
  const [first, ...rest] = sides;
  return first ? { occasion, sides: [first, ...rest] } : null;
}

/**
 * "Swap due" at Resume (slice 3a, call 17): the named due sides' lists, each on the next Fighter
 * (`questionOf`), and one line for each due side with no names. Both may be empty, not together.
 */
export interface SwapQuestion {
  occasion: SwapOccasion;
  sides: SideQuestion[];
  lines: { corner: PickerCorner; teamName: string }[];
}

/** The window's question: the due sides `questionOf` listed, and a line for each other one. */
export function swapQuestionOf(
  match: MatchInfo,
  occasion: SwapOccasion,
  sides: SideQuestion[],
): SwapQuestion {
  const bout = boutNames(match);
  const lines = occasion.corners
    .filter(({ color }) => !sides.some((side) => side.corner === color))
    .map(({ color }) => ({ corner: color, teamName: color === 'red' ? bout.red : bout.blue }));
  return { occasion, sides, lines };
}

/** The window's question, not "Who starts?" nor "Change fighter". */
export const isSwapQuestion = (
  question: WhoStartsQuestion | SwapQuestion,
): question is SwapQuestion => 'lines' in question;

const pickedEntry = (side: SideQuestion, picks: WhoStartsPicks) =>
  side.entries.find((entry) => entry.key === picks[side.corner]);

/** Every side asked has a pick, or in a duel "Duel lost: no Fighter" where it may end it (B4). */
export const isAnswered = (
  question: { occasion: WhoStartsOccasion; sides: readonly SideQuestion[] },
  picks: WhoStartsPicks,
): boolean =>
  lossAllowed(question, picks) &&
  question.sides.every((side) => noFighterOf(question, side, picks) || !!pickedEntry(side, picks));

/** The swaps an occasion answers (call 17): every due side's, or "Change fighter"'s own side's. */
export function answersOf(occasion: WhoStartsOccasion): readonly SwapDueSide[] {
  if (occasion.kind === 'swap') return occasion.corners;
  if (occasion.kind === 'change' && occasion.answer) {
    return [{ color: occasion.corner, due: occasion.answer }];
  }
  return [];
}

/**
 * What a Confirm writes: each side's pick with the swap due on that side (written in the change's
 * own transaction, `queueLineup`; a pick of who is on writes no row and still answers), and the
 * swaps of the due sides with no list (a nameless team), answered on their own.
 */
export function writesOf(
  question: { occasion: WhoStartsOccasion; sides: readonly SideQuestion[] },
  picks: WhoStartsPicks,
): { changes: { pick: LineupPick; answer?: SwapDue }[]; answers: SwapDue[] } {
  const due = answersOf(question.occasion);
  const answerOn = (corner: PickerCorner) => due.find(({ color }) => color === corner)?.due;
  const changes = question.sides.flatMap((side) => {
    const answer = answerOn(side.corner);
    return changesOf({ ...question, sides: [side] }, picks).map((pick) => ({ pick, answer }));
  });
  const listed = question.sides.map((side) => side.corner);
  const answers = due.filter(({ color }) => !listed.includes(color)).map((side) => side.due);
  return { changes, answers };
}

/**
 * The pick of each side answered: who, never a Reserve's number. Its turn, a Reserve's number and
 * whether it writes at all are the queue's, from one read (`turnFor`). A duel's pick is for that
 * duel, with its plan's regular duels (B2a: both or neither).
 */
export function changesOf(
  { occasion, sides }: { occasion: WhoStartsOccasion; sides: readonly SideQuestion[] },
  picks: WhoStartsPicks,
): LineupPick[] {
  const duel = 'duel' in occasion ? { duel: occasion.duel, rounds: occasion.rounds } : {};
  return sides.flatMap((side): LineupPick[] => {
    const entry = pickedEntry(side, picks);
    if (!entry) return [];
    const { teamId, teamName } = side;
    const { seat, teamSlotId, name } = entry;
    return [{ teamId, teamName, position: seat, teamSlotId, name, ...duel }];
  });
}

/**
 * "Change fighter" is live while the bout is in play and its clock is halted on this pad (design
 * call 6), on a bout that is not locked. In the middle of a round nothing asks (ruling 1188).
 */
export const changeFighterLive = (
  boutStatus: string,
  clock: ClockStatus | undefined,
  locked: boolean,
): boolean => boutStatus === 'paused' && clock === 'halted' && !locked;
