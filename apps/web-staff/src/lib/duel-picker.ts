/**
 * "Who fights?" (slice 6, calls 28 and 30; rulings 1242, 1243, 1308), pure: one side's question
 * at a duel's Start, "Wrong Fighter"'s at a halt in it (ruling 1309), and the one place a Start's
 * occasion is built. The pre-choice and who fought are `@myclash/types/duels`' (one owner for the
 * pad and the TV); this file maps them onto the picker's list (`lib/fighter-picker.ts`, which
 * hands a duel occasion here).
 */
import type { SeriesPlan } from '@myclash/types';
import { duelDefaultOf, duelNumberOf, duelPairOf, foughtIn } from '@myclash/types/duels';
import type { BoutTeam, SlotStamp, TeamOrder } from '@myclash/types/lineups';
import type { UnionRow } from '../offline/kept-lineups';
import type {
  PickerCorner,
  PickerEntry,
  SideQuestion,
  WhoStartsOccasion,
  WhoStartsPicks,
} from './fighter-picker';

/**
 * The occasion of the Start of round `round` (the bout's Start is round 1): "Who fights?" for
 * duel `round` on a duel bout; else "Who starts?" at the bout's Start and "Who starts round N?"
 * after it, as before slice 6. The bout's Start and "Start round N" both ask here. The extra duel
 * says when nobody for either team may end it (`levelEnd`: the phase's `chainAllowsLevelEnd`, call
 * 31); a regular duel always may (ruling 1310). The bout's Start says `false`: duel 1 is never the
 * extra duel.
 */
export function startOccasion(
  plan: SeriesPlan,
  round: number,
  levelEnd: boolean,
): Extract<WhoStartsOccasion, { kind: 'start' | 'round' | 'duel' }> {
  if (plan.duels) {
    const drawn = round > plan.rounds && levelEnd ? { levelEnd: true as const } : {};
    return { kind: 'duel', duel: round, rounds: plan.rounds, ...drawn };
  }
  return round === 1 ? { kind: 'start' } : { kind: 'round', round };
}

/** "Duel lost: no Fighter" (Q2, ruling 1243): a side's answer in "Who fights?", nobody fights. */
export const NO_FIGHTER = 'no-fighter';

/**
 * Whether nobody for either team may end this duel: a regular duel (ruling 1310), or the extra one
 * where its chain allows a level end (call 31).
 */
export const nobodyMayLose = (duel: { duel: number; rounds: number; levelEnd?: true }): boolean =>
  duel.duel <= duel.rounds || duel.levelEnd === true;

type Asked = { occasion: WhoStartsOccasion; sides: readonly SideQuestion[] };

/** Whether `side` answered "Duel lost: no Fighter". Only a duel offers it. */
export const noFighterOf = (question: Asked, side: SideQuestion, picks: WhoStartsPicks): boolean =>
  question.occasion.kind === 'duel' && picks[side.corner] === NO_FIGHTER;

/**
 * Who loses the duel at Confirm: the side that answered "Duel lost: no Fighter", both when both
 * did (ruling 1310: a drawn duel). Null when none did, and outside a duel.
 */
export function lostOf(
  question: Asked,
  picks: WhoStartsPicks,
): { lost: 'red' | 'blue' | 'both'; duel: number } | null {
  const { occasion } = question;
  if (occasion.kind !== 'duel') return null;
  const missing = question.sides.filter((side) => noFighterOf(question, side, picks));
  const [first] = missing;
  if (!first) return null;
  return { lost: missing.length > 1 ? 'both' : first.corner, duel: occasion.duel };
}

/** No loss, or one the server takes: "nobody" in the extra duel only where `nobodyMayLose`. */
export function lossAllowed(question: Asked, picks: WhoStartsPicks): boolean {
  const { occasion } = question;
  return (
    occasion.kind !== 'duel' || lostOf(question, picks)?.lost !== 'both' || nobodyMayLose(occasion)
  );
}

/** The entry of a pre-choice: the member's, else the seat of a number with no member. */
function entryOf(entries: readonly PickerEntry[], who: SlotStamp | null): string | null {
  if (who === null) return null;
  const entry = entries.find((one) =>
    who.teamSlotId === null
      ? one.key === `seat-${who.position}`
      : one.teamSlotId === who.teamSlotId,
  );
  return entry?.key ?? null;
}

/**
 * Whether an entry is offered in duel `duel` (call 47): a member or a Reserve always; a seat with no
 * member ("Fighter 3", ruling 1179) only in the duel fought under its number (ruling 1239,
 * `duelNumberOf`) and in the extra duel (ruling 1308). "Nobody fights twice" (ruling 1243) cannot
 * be checked on a seat with no name. "Who fights?" and "Wrong Fighter" both list by it.
 */
export function offeredIn(
  entry: PickerEntry,
  order: TeamOrder | null,
  { duel, rounds }: { duel: number; rounds: number },
): boolean {
  return entry.teamSlotId !== null || duel > rounds || entry.seat === duelNumberOf(order, duel);
}

/**
 * One named side asked at duel `duel`'s Start. Every named side is asked, also one that has a
 * line-up already (correction 5): each duel is confirmed (ruling 1242). It opens on `duelDefaultOf`
 * (the duel's own pick after a reload, else the duel's number's holder, else the first who has not
 * fought, else nobody); each member who fought another regular duel is marked with it (none in the
 * extra duel, ruling 1308). A seat with no member is listed only where `offeredIn` says (call 47).
 * `rows` is the tablet's union: who is on now and who fought. A
 * Reserve's number is `taken`'s (the write's own rule); `number` is the duel's.
 */
export function duelSideOf(
  side: Omit<SideQuestion, 'chosen' | 'number' | 'fought'>,
  team: BoutTeam,
  rows: readonly UnionRow[],
  order: TeamOrder | null,
  { duel, rounds }: { duel: number; rounds: number },
): SideQuestion {
  const entries = side.entries.filter((entry) => offeredIn(entry, order, { duel, rounds }));
  const fought: Record<string, number> = {};
  for (const [teamSlotId, other] of foughtIn(rows, side.teamId, duel, rounds)) {
    const entry = entries.find((one) => one.teamSlotId === teamSlotId);
    if (entry) fought[entry.key] = other;
  }
  const chosen = entryOf(entries, duelDefaultOf(team, rows, side.teamId, duel, order, rounds));
  return { ...side, entries, chosen, number: duelNumberOf(order, duel), fought };
}

/**
 * "Wrong Fighter" (ruling 1309; call 39): its one side (`corner`), at a halt of the running duel
 * `duel`; the other side is not asked. It lists the side's entries but the Fighter on (the duel's
 * pair, `duelPairOf`) and each member who fought another regular duel (`foughtIn`; nobody in the
 * extra duel, ruling 1308, so there every entry but the one on). A seat with no member is listed
 * by the rule "Who fights?" lists it by (`offeredIn`, call 47). Nothing is pre-chosen. The pick is a change of this same duel
 * (`changesOf`): the duel's pair moves, and nothing is written on its hits (ruling 1178). `rows`
 * is the tablet's union.
 */
export function wrongSideOf(
  side: Omit<SideQuestion, 'chosen' | 'number' | 'fought'>,
  rows: readonly UnionRow[],
  order: TeamOrder | null,
  { corner, duel, rounds }: { corner: PickerCorner; duel: number; rounds: number },
): SideQuestion[] {
  if (side.corner !== corner) return [];
  const fought = foughtIn(rows, side.teamId, duel, rounds);
  const on = entryOf(side.entries, duelPairOf(rows, side.teamId, duel));
  const entries = side.entries.filter(
    (entry) =>
      entry.key !== on &&
      offeredIn(entry, order, { duel, rounds }) &&
      (entry.teamSlotId === null || !fought.has(entry.teamSlotId)),
  );
  return [{ ...side, entries, chosen: null, number: duelNumberOf(order, duel) }];
}
