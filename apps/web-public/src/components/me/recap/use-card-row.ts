'use client';

import { useRef, useState, type KeyboardEvent } from 'react';

const middleOf = (card: HTMLElement) => card.offsetLeft + card.offsetWidth / 2;
const cardsOf = (row: HTMLElement) => [...row.children] as HTMLElement[];

/** The card whose middle is the nearest to the middle of the row. */
function cardInView(row: HTMLElement): number {
  const middle = row.scrollLeft + row.clientWidth / 2;
  const away = cardsOf(row).map((card) => Math.abs(middleOf(card) - middle));
  return away.indexOf(Math.min(...away));
}

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1 };

/**
 * A row of cards that scrolls sideways and stops at each one. `inView` reads the row at that moment; `at` is what the
 * page last drew.
 *
 * The race: a second press of "next" while the row still glides to the card of the first one. The step then counts
 * from the card that the row goes to, not from the one it leaves. A glide that she stops, with a wheel or a finger,
 * goes nowhere any more. `scrollend` says that a glide is over, and only recent versions of Safari have it.
 */
export function useCardRow() {
  const row = useRef<HTMLUListElement>(null);
  const goingTo = useRef<number | null>(null);
  const [at, setAt] = useState(0);

  const inView = () => (row.current ? cardInView(row.current) : 0);

  const stopped = () => {
    goingTo.current = null;
  };

  const onScroll = () => {
    const now = inView();
    if (now === goingTo.current) stopped();
    setAt(now);
  };

  const go = (step: number) => {
    const list = row.current;
    const next = (goingTo.current ?? inView()) + step;
    const card = list && cardsOf(list)[next];
    if (!card) return;
    goingTo.current = next;
    // How it moves is the row's class: it glides, and jumps for somebody who wants less motion.
    list.scrollTo({ left: middleOf(card) - list.clientWidth / 2 });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    const step = STEPS[event.key];
    // Alt and an arrow is the browser's own way back.
    if (!step || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    go(step);
  };

  const rowEvents = {
    onScroll,
    onScrollEnd: stopped,
    onWheel: stopped,
    onPointerDown: stopped,
  };
  return { row, at, inView, go, rowEvents, onKeyDown };
}
