'use client';

import { useLayoutEffect, useRef } from 'react';
import { SegmentedTabs } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import type { FoughtRound } from '@/lib/replay/bout-rounds';
import type { Pair } from '@/lib/replay/steps';
import { summaryPlanOf, type MatchSummary } from './match-row';

/** A finger wide each: a strip that is wider than the phone scrolls inside its own track. */
const FINGER = '[&>button]:min-h-11 [&>button]:min-w-11 [&>button]:shrink-0 [&>button]:basis-auto';
/** The chosen round is a state. The one accent of the page is on Play, its live action (D42). */
const INK =
  '[--color-accent-foreground:var(--color-background)] [--color-accent:var(--color-foreground)]';

/** Brings the chosen button to the middle of its track, before the paint. The track alone moves, never the page. */
function useChosenInView(chosen: number | undefined) {
  const strip = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const track = strip.current?.querySelector('[role="tablist"]');
    const tab = track?.querySelector('[aria-selected="true"]');
    if (!track || !tab) return;
    const [own, box] = [tab.getBoundingClientRect(), track.getBoundingClientRect()];
    track.scrollLeft += own.left + own.width / 2 - (box.left + box.width / 2);
  }, [chosen]);
  return strip;
}

interface RoundChoiceProps {
  rounds: readonly FoughtRound[];
  chosen: FoughtRound | undefined;
  choose: (round: number) => void;
  /** Red's first. */
  won: Pair;
  summary: MatchSummary;
}

/**
 * One button for each round of a finished bout (ruling 1967): which line is drawn. A series of duels
 * names them as the list of its duels does (`duel-list.tsx`): "1", "2", "Extra duel". Nothing on a bout
 * of one round, nor on one that is not finished: it holds no list of rounds.
 *
 * Above them, the rounds won: the replay's so far while it plays, so a rest says them beside the line.
 */
export function RoundChoice({ rounds, chosen, choose, won, summary }: RoundChoiceProps) {
  const { t } = useI18n();
  const strip = useChosenInView(chosen?.round);
  if (!chosen || rounds.length < 2) return null;
  const { duels, rounds: regular } = summaryPlanOf(summary);
  const name = t(duels ? 'scoring.rounds.duelsTally' : 'scoring.rounds.seriesTally');
  return (
    <div ref={strip}>
      {/* The strip has this name already, and the board says the rounds won. */}
      <p
        aria-hidden="true"
        className="mb-1 flex justify-between text-xs font-bold tracking-wide text-muted uppercase"
      >
        {name}
        <span
          data-testid="rounds-won"
          className="font-mono text-base leading-4 text-foreground tabular-nums"
        >
          {won.join('–')}
        </span>
      </p>
      <SegmentedTabs
        aria-label={name}
        tabs={rounds.map(({ round }) => ({
          value: String(round),
          label: duels && round > regular ? t('scoring.rounds.extraDuel') : round,
        }))}
        value={String(chosen.round)}
        onChange={(value) => choose(Number(value))}
        className={`mb-2 ${FINGER} ${INK}`}
      />
    </div>
  );
}
