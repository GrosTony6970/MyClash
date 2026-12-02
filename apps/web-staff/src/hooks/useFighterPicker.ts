'use client';

/**
 * The pad's fighter picker (slice 2b, calls 7 and 8): "Who starts?" at the Start of a team bout and
 * at each "Start round N", and "Change fighter" at a halt. The list, the pre-choice and the pick
 * are pure (`lib/fighter-picker.ts`); this reads the tablet and writes.
 *
 * WHAT IS ASKED is read from the tablet at the tap (`readLineupUnion`: the kept line-ups and the
 * queued changes; `readStandingRows` for "Change fighter"), never from the screen's copy: the
 * answer decides what is written. Race: a list read between the question and Confirm can bring
 * another tablet's entry; the pick is then written as a new change, with the number the question
 * showed (the one on before the mistaken pick). Accepted: one tablet per piste (ruling 1279).
 *
 * Confirm writes the changes, then runs what was asked for (the Start, or the round press; nothing
 * for "Change fighter"), so the queue holds the line-up before the press. The turn of each change,
 * and whether it rewrites the side's last one, are decided in the transaction that writes it
 * (`queueLineup`, call 5). Cancel writes nothing. All of it is the tablet's own store: it works
 * with no network.
 */
import { useCallback, useState } from 'react';
import type { MatchInfo } from '../components/MatchView';
import {
  changesOf,
  isAnswered,
  namedCorners,
  questionOf,
  type PickerCorner,
  type WhoStartsOccasion,
  type WhoStartsPicks,
  type WhoStartsQuestion,
} from '../lib/fighter-picker';
import { boutNames } from '../lib/held-hit';
import { readLineupUnion, type UnionRow } from '../offline/kept-lineups';
import { queueLineup } from '../offline/lineup-queue';
import { readStandingRows } from '../offline/lineup-turn';
import type { SyncEngine } from '../offline/sync';
import { writeHit } from './useScoringSubmit';

type Translate = (key: string, values?: Record<string, string | number>) => string;
type Proceed = () => Promise<unknown> | void;

/**
 * The rows the question stands on. "Change fighter" on a team: without the side's change a pick
 * now rewrites (`readStandingRows`), so a correction's leaving Fighter is the one on before the
 * mistaken pick (ruling 1187).
 */
function rowsFor(match: MatchInfo, occasion: WhoStartsOccasion): Promise<UnionRow[]> {
  if (occasion.kind !== 'change') return readLineupUnion(match.id);
  const teamId = occasion.corner === 'red' ? match.redTeamId : match.blueTeamId;
  return teamId ? readStandingRows(match.id, teamId) : readLineupUnion(match.id);
}

/** The question, read from the tablet at the tap. A bout with no named side reads nothing. */
export function questionFor(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
): Promise<WhoStartsQuestion | null> {
  if (namedCorners(match).length === 0) return Promise.resolve(null);
  return rowsFor(match, occasion).then((union) => questionOf(match, union, occasion));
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

/**
 * Confirm: the changes are written on the tablet (each turn decided as it is written), and only
 * then `proceed`. A side with no pick writes nothing and proceeds with nothing; a store that
 * refuses the write presses nothing either.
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
      for (const pick of changesOf(question, picks)) {
        await queueLineup({ matchId: match.id, bout, pick });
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
  /** "Change fighter" for one side, at a halt (call 8): asks; Confirm writes the change only. */
  askChange: (corner: PickerCorner) => Promise<void>;
  pick: (corner: PickerCorner, key: string) => void;
  confirm: () => Promise<void>;
  cancel: () => void;
}

interface Asked {
  question: WhoStartsQuestion;
  picks: WhoStartsPicks;
  proceed: Proceed;
}

interface PickerArgs {
  match: MatchInfo;
  syncEngine: Pick<SyncEngine, 'sendBehind'> | null | undefined;
  setError: (message: string | null) => void;
  t: Translate;
}

/** The dialog's state, owned by the bout's screen (`MatchView`), shown by `WhoStartsDialog`. */
export function useFighterPicker(args: PickerArgs): FighterPicker {
  const { match, syncEngine, setError, t } = args;
  const [asked, setAsked] = useState<Asked | null>(null);

  // The tap's own alert when the tablet cannot read who is on: the same as a hit it cannot write.
  const ask = useCallback(
    async (occasion: WhoStartsOccasion, proceed: Proceed) => {
      const read = await askThen(match, occasion, proceed, (question) => {
        const picks = Object.fromEntries(question.sides.map((side) => [side.corner, side.chosen]));
        setAsked({ question, picks, proceed });
      });
      if (read === 'not_saved') setError(t('scoring.lice.hitNotSaved'));
    },
    [match, setError, t],
  );

  // Nothing follows a change of fighter: the clock stays halted until the official resumes.
  const askChange = useCallback(
    (corner: PickerCorner) => ask({ kind: 'change', corner }, () => undefined),
    [ask],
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
    askChange,
    pick,
    confirm,
    cancel,
  };
}
