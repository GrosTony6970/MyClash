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
 *     Fighter's number at "Change fighter"; number 1 with nobody on (ruling 1204). "This Match" is
 *     the rows not voided: after a reset or a re-fill she starts fresh. That is the rule even when
 *     it leaves one number held by two persons' rows across the Match: Chloé took 1 for Anna, Anna
 *     came back; Chloé, picked while Ben (2) is on, goes on as 1 again, not as Ben's 2.
 *
 * The turn of each pick, and whether it is written at all (who is on already: nothing), are decided
 * by the queue in the transaction that writes it (`queueLineup`, call 5), never here.
 */
import { onPisteOf, proposedNext, type BoutTeam, type OnPiste } from '@myclash/types/lineups';
import { onPisteLabel } from '@myclash/ui/on-piste';
import type { MatchInfo } from '../components/MatchView';
import type { ClockStatus } from '../components/scoreboard-clock';
import type { UnionRow } from '../offline/kept-lineups';
import type { LineupPick } from '../offline/lineup-turn';
import { namedMembers } from './bout-read';
import { boutNames } from './held-hit';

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
   * The number a Reserve with no number yet takes here: pre-chosen, or the leaving one, or 1 with
   * nobody.
   */
  number: number;
  /** The entry chosen when the dialog opens; null on a side that opens empty (rulings 1202, 1204). */
  chosen: string | null;
  /** The first number each Reserve took in this Match, by her entry's key (ruling 1282). */
  taken: Record<string, number>;
}

export type WhoStartsOccasion =
  { kind: 'start' } | { kind: 'round'; round: number } | { kind: 'change'; corner: PickerCorner };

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
 * The number this entry goes on as: its seat; for a Reserve, the first number she took in this
 * Match (ruling 1282), else the number a Reserve takes on this side.
 */
export function numberFor(side: SideQuestion, entry: PickerEntry): number {
  if (entry.seat !== null) return entry.seat;
  return side.taken[entry.key] ?? side.number;
}

/**
 * The first number each Reserve of this team took in this Match: the number of her row of the
 * lowest turn that is not voided (a reset or a re-fill voids the rows). The union holds one row
 * per turn.
 */
function takenBy(
  entries: readonly PickerEntry[],
  union: readonly UnionRow[],
  teamId: string,
): Record<string, number> {
  const first = new Map<string, UnionRow>();
  for (const row of union) {
    if (row.teamId !== teamId || row.voided || row.teamSlotId === null) continue;
    const now = first.get(row.teamSlotId);
    if (now === undefined || row.turn < now.turn) first.set(row.teamSlotId, row);
  }
  const taken: Record<string, number> = {};
  for (const { key, seat, teamSlotId } of entries) {
    const row = seat === null && teamSlotId !== null ? first.get(teamSlotId) : undefined;
    if (row) taken[key] = row.position;
  }
  return taken;
}

/**
 * What "Who starts?" opens on. With who is on: that Fighter, with that number; a Fighter no longer
 * listed (removed since) gives the seat of that number. With nobody: seat 1 at the Start, nothing
 * at "Start round N" (ruling 1202); a Reserve then takes number 1.
 */
function preChosen(entries: PickerEntry[], on: OnPiste | null, occasion: WhoStartsOccasion) {
  if (on === null) return { chosen: occasion.kind === 'start' ? 'seat-1' : null, number: 1 };
  const own = entries.find((entry) => on.teamSlotId !== null && entry.teamSlotId === on.teamSlotId);
  const key = own?.key ?? `seat-${on.position}`;
  return { chosen: entries.some((entry) => entry.key === key) ? key : null, number: on.position };
}

/**
 * What "Change fighter" opens on (call 8): the proposed next Fighter. A Reserve with no number yet
 * takes the leaving Fighter's number. With nobody on, nothing is pre-chosen and a Reserve takes
 * number 1 (ruling 1204). `union` holds the rows the change stands on (`readStandingRows`): when
 * the pick rewrites a mistaken change, the leaving Fighter is the one on before it (ruling 1187).
 */
function proposal(
  team: BoutTeam,
  entries: PickerEntry[],
  union: readonly UnionRow[],
  teamId: string,
) {
  const on = onPisteOf(union, teamId);
  const next = proposedNext(team, union, teamId);
  if (on === null || next === null) return { chosen: null, number: 1 };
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

/** The corners a picker may ask: a team with a named member known ("Change fighter" shows there). */
export const namedCorners = (match: MatchInfo): PickerCorner[] =>
  namedSides(match).map((side) => side.corner);

/** The question, from the tablet's union of line-ups; null when no side is asked. */
export function questionOf(
  match: MatchInfo,
  union: readonly UnionRow[],
  occasion: WhoStartsOccasion,
): WhoStartsQuestion | null {
  const sides = namedSides(match).flatMap(({ corner, teamId, team, teamName }) => {
    const entries = pickerEntries(team);
    const side = { corner, teamId, teamName, entries, taken: takenBy(entries, union, teamId) };
    if (occasion.kind === 'change') {
      return corner === occasion.corner
        ? [{ ...side, ...proposal(team, entries, union, teamId) }]
        : [];
    }
    const on = onPisteOf(union, teamId);
    if (occasion.kind === 'start' && on !== null) return [];
    return [{ ...side, ...preChosen(entries, on, occasion) }];
  });
  const [first, ...rest] = sides;
  return first ? { occasion, sides: [first, ...rest] } : null;
}

const pickedEntry = (side: SideQuestion, picks: WhoStartsPicks) =>
  side.entries.find((entry) => entry.key === picks[side.corner]);

/** Every side asked has a pick. */
export const isAnswered = (question: WhoStartsQuestion, picks: WhoStartsPicks): boolean =>
  question.sides.every((side) => pickedEntry(side, picks) !== undefined);

/** The pick of each side answered. Its turn, and whether it writes at all, are the queue's. */
export function changesOf(question: WhoStartsQuestion, picks: WhoStartsPicks): LineupPick[] {
  return question.sides.flatMap((side) => {
    const entry = pickedEntry(side, picks);
    if (!entry) return [];
    const { teamId, teamName } = side;
    const { teamSlotId, name } = entry;
    return [{ teamId, teamName, position: numberFor(side, entry), teamSlotId, name }];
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
