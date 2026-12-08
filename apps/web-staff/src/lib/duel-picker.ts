/**
 * "Who fights?" (slice 6, calls 28 and 30; rulings 1242, 1243, 1308), pure: one side's question
 * at a duel's Start, and the one place a Start's occasion is built. The pre-choice and who fought
 * are `@myclash/types/duels`' (one owner for the pad and the TV); this file maps them onto the
 * picker's list (`lib/fighter-picker.ts`, which hands a duel occasion here).
 */
import type { SeriesPlan } from '@myclash/types';
import { duelDefaultOf, duelNumberOf, foughtIn } from '@myclash/types/duels';
import type { BoutTeam, SlotStamp, TeamOrder } from '@myclash/types/lineups';
import type { UnionRow } from '../offline/kept-lineups';
import type { PickerEntry, SideQuestion, WhoStartsOccasion } from './fighter-picker';

/**
 * The occasion of the Start of round `round` (the bout's Start is round 1): "Who fights?" for
 * duel `round` on a duel bout; else "Who starts?" at the bout's Start and "Who starts round N?"
 * after it, as before slice 6. The bout's Start and "Start round N" both ask here.
 */
export function startOccasion(
  plan: SeriesPlan,
  round: number,
): Extract<WhoStartsOccasion, { kind: 'start' | 'round' | 'duel' }> {
  if (plan.duels) return { kind: 'duel', duel: round, rounds: plan.rounds };
  return round === 1 ? { kind: 'start' } : { kind: 'round', round };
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
