'use client';

/**
 * "Who starts?" (slice 2b, call 7; rulings 1186, 1191, 1202): the question the pad asks at the
 * Start of a team bout and at each "Start round N", and the change of fighter each answer writes.
 *
 * WHAT IS ASKED is read from the tablet at the tap (`readLineupUnion`: the kept line-ups and the
 * queued changes), never from the screen's copy: the answer decides what is written.
 *   - Only a side with a named member is asked. A side whose members are not known ('unknown', a
 *     first open whose summary failed) is a side with no named member known: not asked.
 *   - At the Start, a side that already has a line-up (kept or queued) is not asked; seat 1 is
 *     pre-chosen.
 *   - At "Start round N", every named side is asked, pre-filled with who is on now. A side with
 *     no line-up (a relay started on a pad of before 2b) opens empty, nothing pre-chosen, and
 *     Confirm waits for its pick (ruling 1202).
 *   - A seat takes its own number. A Reserve takes the pre-chosen number: she replaces that
 *     seat's Fighter (ruling 1191); number 1 on an empty side, the number the Start pre-chooses.
 *   - Keeping who is on writes nothing; another Fighter writes the next turn.
 *
 * Confirm writes the changes, then runs what was asked for (the Start, or the round press), so
 * the queue holds the line-up before the press. Cancel writes nothing. All of it is the tablet's
 * own store: it works with no network.
 */
import { useCallback, useState } from 'react';
import { nextTurnOf, onPisteOf, type BoutTeam, type OnPiste } from '@myclash/types/lineups';
import type { MatchInfo } from '../components/MatchView';
import { namedMembers } from '../lib/bout-read';
import { boutNames } from '../lib/held-hit';
import type { LineupChange } from '../offline/db';
import { readLineupUnion, type UnionRow } from '../offline/kept-lineups';
import { queueLineup } from '../offline/lineup-queue';
import type { SyncEngine } from '../offline/sync';
import { writeHit } from './useScoringSubmit';

type Translate = (key: string, values?: Record<string, string | number>) => string;
export type PickerCorner = 'red' | 'blue';
type Proceed = () => Promise<unknown> | void;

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
  /** The number a Reserve picked here takes: the pre-chosen one, or 1 on an empty side. */
  number: number;
  /** The entry chosen when the dialog opens; null on a side that opens empty (ruling 1202). */
  chosen: string | null;
}

export type WhoStartsOccasion = { kind: 'start' } | { kind: 'round'; round: number };

export interface WhoStartsQuestion {
  occasion: WhoStartsOccasion;
  sides: SideQuestion[];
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

/** The entry's words: the Fighter's name, or "Fighter 3" for an empty seat (ruling 1179). */
export function pickerEntryLabel(entry: PickerEntry, t: Translate): string {
  return entry.name ?? t('pad.whoStarts.emptySeat', { position: entry.seat ?? 0 });
}

/** A Reserve's mark, with the number she goes on as (ruling 1191). */
export function reserveMark(number: number, t: Translate): string {
  return t('pad.whoStarts.reserveAs', { position: number });
}

/**
 * What the dialog opens on. With who is on: that Fighter, with that number; a Fighter no longer
 * listed (removed since) gives the seat of that number. With nobody: seat 1 at the Start, nothing
 * at "Start round N" (ruling 1202); a Reserve then takes number 1.
 */
function preChosen(entries: PickerEntry[], on: OnPiste | null, occasion: WhoStartsOccasion) {
  if (on === null) return { chosen: occasion.kind === 'start' ? 'seat-1' : null, number: 1 };
  const own = entries.find((entry) => on.teamSlotId !== null && entry.teamSlotId === on.teamSlotId);
  const key = own?.key ?? `seat-${on.position}`;
  return { chosen: entries.some((entry) => entry.key === key) ? key : null, number: on.position };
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

/** The question, from the tablet's union of line-ups; null when no side is asked. */
export function questionOf(
  match: MatchInfo,
  union: readonly UnionRow[],
  occasion: WhoStartsOccasion,
): WhoStartsQuestion | null {
  const sides = namedSides(match).flatMap(({ corner, teamId, team, teamName }) => {
    const on = onPisteOf(union, teamId);
    if (occasion.kind === 'start' && on !== null) return [];
    const entries = pickerEntries(team);
    return [{ corner, teamId, teamName, entries, ...preChosen(entries, on, occasion) }];
  });
  return sides.length > 0 ? { occasion, sides } : null;
}

/** The question, read from the tablet at the tap. A bout with no named side reads nothing. */
export function questionFor(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
): Promise<WhoStartsQuestion | null> {
  if (namedSides(match).length === 0) return Promise.resolve(null);
  return readLineupUnion(match.id).then((union) => questionOf(match, union, occasion));
}

const pickedEntry = (side: SideQuestion, picks: WhoStartsPicks) =>
  side.entries.find((entry) => entry.key === picks[side.corner]);

/** Every side asked has a pick. */
export const isAnswered = (question: WhoStartsQuestion, picks: WhoStartsPicks): boolean =>
  question.sides.every((side) => pickedEntry(side, picks) !== undefined);

/** The changes the picks write: none for a side that keeps who is on; the next turn otherwise. */
export function changesOf(
  question: WhoStartsQuestion,
  picks: WhoStartsPicks,
  union: readonly UnionRow[],
): LineupChange[] {
  return question.sides.flatMap((side) => {
    const entry = pickedEntry(side, picks);
    if (!entry) return [];
    const position = entry.seat ?? side.number;
    const on = onPisteOf(union, side.teamId);
    if (on?.position === position && on.teamSlotId === entry.teamSlotId) return [];
    const { teamId, teamName } = side;
    const turn = nextTurnOf(union, teamId);
    return [
      {
        teamId,
        teamName,
        turn,
        position,
        teamSlotId: entry.teamSlotId,
        name: entry.name,
        rewrites: null,
      },
    ];
  });
}

/** The tap: opens the question, or runs `proceed` at once when nothing is asked. */
export async function askThen(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
  proceed: Proceed,
  open: (question: WhoStartsQuestion) => void,
): Promise<void> {
  const question = await questionFor(match, occasion);
  if (question) open(question);
  else await proceed();
}

/**
 * Confirm: the changes are written on the tablet (the turn read from it now), and only then
 * `proceed`. A side with no pick writes nothing and proceeds with nothing; a store that refuses
 * the write presses nothing either.
 */
export async function answerThen(
  match: MatchInfo,
  question: WhoStartsQuestion,
  picks: WhoStartsPicks,
  proceed: Proceed,
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined,
): Promise<'saved' | 'not_saved' | 'unanswered'> {
  if (!isAnswered(question, picks)) return 'unanswered';
  const bout = boutNames(match);
  const written = await writeHit(
    async () => {
      const union = await readLineupUnion(match.id);
      for (const lineup of changesOf(question, picks, union)) {
        await queueLineup({ matchId: match.id, bout, lineup });
      }
    },
    syncEngine,
    undefined,
  );
  if (written === 'saved') await proceed();
  return written;
}

export interface FighterPicker {
  question: WhoStartsQuestion | null;
  picks: WhoStartsPicks;
  ready: boolean;
  /** At the Start, or "Start round N": asks, or runs `proceed` at once. */
  ask: (occasion: WhoStartsOccasion, proceed: Proceed) => Promise<void>;
  pick: (corner: PickerCorner, key: string) => void;
  confirm: () => Promise<void>;
  cancel: () => void;
}

interface Asked {
  question: WhoStartsQuestion;
  picks: WhoStartsPicks;
  proceed: Proceed;
}

/** The dialog's state, owned by the bout's screen (`MatchView`), shown by `WhoStartsDialog`. */
export function useFighterPicker(args: {
  match: MatchInfo;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
  setError: (message: string | null) => void;
  t: Translate;
}): FighterPicker {
  const { match, syncEngine, setError, t } = args;
  const [asked, setAsked] = useState<Asked | null>(null);

  const ask = useCallback(
    (occasion: WhoStartsOccasion, proceed: Proceed) =>
      askThen(match, occasion, proceed, (question) => {
        const picks = Object.fromEntries(question.sides.map((side) => [side.corner, side.chosen]));
        setAsked({ question, picks, proceed });
      }),
    [match],
  );

  const pick = useCallback((corner: PickerCorner, key: string) => {
    setAsked((now) => now && { ...now, picks: { ...now.picks, [corner]: key } });
  }, []);

  // The dialog closes at the tap, as a press acts at once; the writes follow.
  const confirm = useCallback(async () => {
    if (!asked || !isAnswered(asked.question, asked.picks)) return;
    setAsked(null);
    setError(null);
    const written = await answerThen(match, asked.question, asked.picks, asked.proceed, syncEngine);
    if (written === 'not_saved') setError(t('scoring.lice.hitNotSaved'));
  }, [asked, match, syncEngine, setError, t]);

  const cancel = useCallback(() => setAsked(null), []);

  return {
    question: asked?.question ?? null,
    picks: asked?.picks ?? {},
    ready: asked !== null && isAnswered(asked.question, asked.picks),
    ask,
    pick,
    confirm,
    cancel,
  };
}
