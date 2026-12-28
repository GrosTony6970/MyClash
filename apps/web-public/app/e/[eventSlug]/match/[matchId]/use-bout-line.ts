'use client';

import { useMemo, useState } from 'react';
import { currentLine, foughtRounds, type BoutRows } from '@/lib/replay/bout-rounds';
import type { Shown } from '@/lib/replay/use-replay';

/**
 * Which round's line is drawn, and the hit that is lit on the line and in the list (ruling 1967).
 *
 * A finished bout draws the round the reader chose, the last one first. A bout that is not finished
 * draws the round it stands on and keeps no choice: one made before a reopening is dropped.
 *
 * `pick` is the one place that goes from a hit to its round: a press on the line, or a click, or a tap,
 * on a hit of the list. A mouse that only passes over the list lights the hit (`setHighlight`) and never
 * changes the round under the reader: a hit of another round is then lit in the list alone.
 *
 * A replay (`shown`) says the round and the hit while it is there, playing or paused, and a mouse that
 * passes lights nothing. A press goes to its clock (`jumpTo`). What was chosen and lit before it comes back
 * at its end, but for a hit that the mouse has left since.
 */
export function useBoutLine(
  rows: BoutRows,
  completed: boolean,
  shown: Shown | null,
  jumpTo: (at: { round: number; number: number }) => void,
) {
  const [highlight, setHighlight] = useState<number | null>(null);
  const [asked, setAsked] = useState<number | null>(null);
  if (!completed && asked !== null) setAsked(null);

  const rounds = useMemo(() => (completed ? foughtRounds(rows) : []), [rows, completed]);
  const drawn = shown ? shown.round : asked;
  const chosen = rounds.find(({ round }) => round === drawn) ?? rounds.at(-1);
  const line = useMemo(() => chosen?.series ?? currentLine(rows), [chosen, rows]);

  const choose = (round: number) => {
    if (shown) return jumpTo({ round, number: 0 });
    setAsked(round);
    setHighlight(null);
  };
  const pick = (number: number) => {
    // Every line has a start, and its number is 0: it is the start of the line that is drawn.
    const has = ({ series }: (typeof rounds)[number]) =>
      series.points.some((one) => one.number === number);
    const own = number === 0 ? chosen : rounds.find(has);
    if (shown) return own && jumpTo({ round: own.round, number });
    if (own) setAsked(own.round);
    setHighlight(number);
  };
  return {
    rounds,
    chosen,
    line,
    /** A closed round with no hit has no line: a duel lost and never fought. */
    empty: rounds.length > 1 && line.points.length < 2,
    choose,
    highlight: shown ? shown.number : highlight,
    setHighlight: (number: number | null) => {
      if (!shown || number === null) setHighlight(number);
    },
    /** Absent on a bout of one line that does not play: a click on its list does nothing, as before. */
    pick: shown || rounds.length > 1 ? pick : undefined,
  };
}
