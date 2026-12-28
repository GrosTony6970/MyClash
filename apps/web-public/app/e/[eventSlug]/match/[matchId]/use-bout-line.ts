'use client';

import { useMemo, useState } from 'react';
import { currentLine, foughtRounds, type BoutRows } from '@/lib/replay/bout-rounds';

/**
 * Which round's line is drawn, and the hit that is lit on the line and in the list (ruling 1967).
 *
 * A finished bout draws the round the reader chose, the last one first. A bout that is not finished
 * draws the round it stands on and keeps no choice: one made before a reopening is dropped.
 *
 * `pick` is the one place that goes from a hit to its round: a click, or a tap, on a hit of the list.
 * A mouse that only passes over the list lights the hit (`setHighlight`) and never changes the round
 * under the reader: a hit of another round is then lit in the list alone.
 */
export function useBoutLine(rows: BoutRows, completed: boolean) {
  const [highlight, setHighlight] = useState<number | null>(null);
  const [asked, setAsked] = useState<number | null>(null);
  if (!completed && asked !== null) setAsked(null);

  const rounds = useMemo(() => (completed ? foughtRounds(rows) : []), [rows, completed]);
  const chosen = rounds.find(({ round }) => round === asked) ?? rounds.at(-1);
  const line = useMemo(() => chosen?.series ?? currentLine(rows), [chosen, rows]);

  const choose = (round: number) => {
    setAsked(round);
    setHighlight(null);
  };
  const pick = (number: number) => {
    const own = rounds.find(({ series }) => series.points.some((one) => one.number === number));
    if (own) setAsked(own.round);
    setHighlight(number);
  };
  return {
    rounds,
    chosen,
    line,
    choose,
    highlight,
    setHighlight,
    /** Absent on a bout of one line: a click on its list does nothing, as before. */
    pick: rounds.length > 1 ? pick : undefined,
  };
}
