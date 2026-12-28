'use client';

import { useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { replay as en } from '@myclash/i18n/messages/en/replay';
import { replay as fr } from '@myclash/i18n/messages/fr/replay';
import { createTranslator } from '@myclash/i18n/runtime';
import { useI18n } from '@myclash/next-i18n/client';
import { runsRounds } from '@myclash/types';
import { Button, type Translator } from '@myclash/ui';
import type { CardFace } from '@/lib/picture/card-face';
import type { FoughtRound } from '@/lib/replay/bout-rounds';
import { boutFaceOf } from '@/lib/replay/bout-face';
import { replayStepsOf } from '@/lib/replay/steps';
import { useReplay, type Replay, type Shown } from '@/lib/replay/use-replay';
import { summaryPlanOf, type MatchRow, type MatchSummary } from './match-row';
import { PictureButton } from './picture-button';

/**
 * The part of a bout's page that loads late, and only for a finished bout (ruling 1969): the buttons under
 * the line, the clock of the replay, the picture, and their words. A live bout's page asks for no file of it.
 */

/** This part alone loads them: they are not in the words of every page. */
const WORDS = { en, fr };

/** What the line and the list ask of the replay: to stand on the hit that was pressed. */
export type ReplayControls = Pick<Replay, 'jumpTo'>;

export interface FinishedBoutProps {
  match: MatchRow;
  summary: MatchSummary;
  /** Their hits stand in their place (ruling 1970). */
  rounds: readonly FoughtRound[];
  /** The round that is drawn has no hit, so no line: this part says so in its place. */
  empty: boolean;
  /** As the page prints them, with other words for a name that it could not read. */
  redName: string;
  blueName: string;
  /** What the bout is: another one stops the replay (`useShownStep`). Null: it is not public. */
  contentKey: string | null;
  onShow: (shown: Shown | null) => void;
  controls: Ref<ReplayControls>;
}

/** Under the line of a finished bout: Play, and beside it the picture. */
export function FinishedBout({
  match,
  summary,
  rounds,
  empty,
  redName,
  blueName,
  contentKey,
  onShow,
  controls,
}: FinishedBoutProps) {
  const { t, locale } = useI18n();
  const say = useMemo(() => createTranslator({ replay: WORDS[locale] }), [locale]);
  const bout = useMemo(() => ({ ...match, plan: summaryPlanOf(summary) }), [match, summary]);
  const steps = useMemo(() => replayStepsOf(bout, rounds), [bout, rounds]);
  const face = useMemo(() => {
    const names = { red: summary.redName, blue: summary.blueName };
    return boutFaceOf(bout, rounds, names, summary, say, t);
  }, [bout, rounds, summary, say, t]);
  // The bout whose replay has just ended: its result is said once, and never that of a corrected one.
  const [ended, setEnded] = useState<string | null>(null);
  const replay = useReplay(steps, contentKey, (shown) => {
    setEnded(shown ? null : contentKey);
    onShow(shown);
  });
  const { jumpTo } = replay;
  useImperativeHandle(controls, () => ({ jumpTo }));

  const line = empty && <EmptyRound say={say} duel={bout.plan.duels} />;
  if (!steps && !face) return line;
  return (
    <>
      {line}
      <Buttons replay={steps && replay} face={face} say={say} />
      <span role="status" className="sr-only">
        {ended === contentKey && resultWords(say, match, summary, redName, blueName)}
      </span>
    </>
  );
}

/**
 * The two buttons of the second place can change without a press on them: a share window that hides the page pauses the
 * replay, and a corrected bout ends it. The one that goes away would drop the keyboard, so it goes to Play. Before the
 * paint the button still holds it.
 */
function useKeptFocus(stands: boolean) {
  const first = useRef<HTMLButtonElement>(null);
  const second = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (second.current?.contains(document.activeElement))
      first.current?.focus({ preventScroll: true });
  }, [stands]);
  return { first, second };
}

/**
 * One row, two places, and never three. Play has the first. The second has the picture's button; while a replay stands
 * still, when the board holds a score of the past over the winner's name, it has the way back to the result.
 *
 * A bout that does not play has the picture alone, and a bout with no picture has Play and the way back. When that
 * alone picture cannot be made, the row keeps its height with nothing in it: the list under it stands still.
 */
function Buttons({
  replay,
  face,
  say,
}: {
  replay: Replay | null;
  face: CardFace | null;
  say: Translator;
}) {
  const playing = replay?.playing ?? false;
  const stands = !!replay?.step && !playing;
  const { first, second } = useKeptFocus(stands);
  const goBack = () => {
    replay?.reset();
    // This button goes away, and the keyboard must not be lost with it.
    first.current?.focus({ preventScroll: true });
  };
  return (
    <div data-testid="bout-buttons" className="mb-4 flex min-h-11 flex-wrap gap-3">
      {replay && <PlayButton ref={first} replay={replay} say={say} />}
      {/* Both stand in one cell, as wide as the wider, and one is seen. So nothing moves when they change places.
          `invisible` takes the other one away from the keyboard and from a screen reader too. */}
      <div
        ref={second}
        className="grid justify-items-start [&>button]:col-start-1 [&>button]:row-start-1"
      >
        {face && <PictureButton face={face} playing={playing} away={stands} say={say} />}
        {replay && (
          <Button
            type="button"
            variant="outline"
            onClick={goBack}
            className={stands ? 'min-h-11' : 'invisible min-h-11'}
          >
            {say('replay.backToResult')}
          </Button>
        )}
      </div>
    </div>
  );
}

function PlayButton({
  ref,
  replay,
  say,
}: {
  ref: Ref<HTMLButtonElement>;
  replay: Replay;
  say: Translator;
}) {
  const { playing, play, pause } = replay;
  return (
    <Button
      ref={ref}
      type="button"
      onClick={playing ? pause : play}
      leftIcon={<Mark playing={playing} />}
      // One width for its two words: what stands beside it does not move.
      className="min-h-11 min-w-28"
    >
      {say(playing ? 'replay.pause' : 'replay.play')}
    </Button>
  );
}

/** The result, as the page prints it: a bout of rounds or of duels says its rounds won. */
function resultWords(
  say: Translator,
  match: MatchRow,
  summary: MatchSummary,
  red: string,
  blue: string,
): string {
  const plan = summaryPlanOf(summary);
  const won = { red, blue, redScore: match.redRoundWins, blueScore: match.blueRoundWins };
  if (plan.duels) return say('replay.endedInDuels', won);
  if (runsRounds(plan)) return say('replay.endedInRounds', won);
  return say('replay.ended', { red, blue, redScore: match.redScore, blueScore: match.blueScore });
}

function Mark({ playing }: { playing: boolean }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
      <path d={playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z'} />
    </svg>
  );
}

/**
 * In the place of the line of a round with no hit: a duel can be lost and never fought. As high as the line,
 * so that nothing under it moves when the replay, or the reader, goes through the rounds.
 */
function EmptyRound({ say, duel }: { say: Translator; duel: boolean }) {
  return (
    <div className="mb-4 rounded-lg border border-border bg-surface px-3 pt-10 pb-12 shadow-xs">
      <p className="flex aspect-[600/220] items-center justify-center text-sm text-muted">
        {say(duel ? 'replay.emptyDuel' : 'replay.emptyRound')}
      </p>
    </div>
  );
}
