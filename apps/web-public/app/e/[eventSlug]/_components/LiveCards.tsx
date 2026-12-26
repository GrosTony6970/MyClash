'use client';

/**
 * The live cards that come and go: the two lists of bouts of the Event's home, and the pistes in play
 * of the Event's screen. A card that arrives fades in, a card that leaves fades out when no new card
 * arrives in its list, and the others glide to their places.
 */

import { useRef, type ReactNode } from 'react';
import { useArrivals, useGlide, useLinger } from '@myclash/ui';

interface ShownCard<T> {
  id: string;
  item: T;
  /** Not in the list any more: it is here for its fade alone, with its last content. */
  leaving: boolean;
  entering: boolean;
}

/**
 * The cards to draw. It is called in the section and not in the list below, because the section goes
 * away with its last card: whether the section is empty is read here, and the first card of an empty
 * section enters too.
 *
 * `items` keep their identity between two renders of one read (the contract of `useLinger`).
 */
export function useLiveCards<T>(
  eventSlug: string,
  items: readonly T[],
  idOf: (item: T) => string,
  armed: boolean,
): ShownCard<T>[] {
  const shown = useLinger(items, idOf, armed);
  // The ids of the cards that are drawn: one that comes back while it leaves does not enter again.
  const ids = shown.map(({ item }) => idOf(item));
  const fresh = useArrivals({ identity: eventSlug, ids, armed });
  return shown.map(({ item, leaving }) => {
    const id = idOf(item);
    return { id, item, leaving, entering: !leaving && fresh.has(id) };
  });
}

/** The list. A part of its own, because the glide reads the layout at each of its commits. */
export function LiveCards<T>({
  cards,
  armed,
  className,
  children,
}: {
  cards: readonly ShownCard<T>[];
  armed: boolean;
  className: string;
  children: (item: T) => ReactNode;
}) {
  const list = useRef<HTMLUListElement>(null);
  const order = cards.map(({ id }) => id);
  useGlide(list, order, { armed, onSetChange: 'survivors' });
  return (
    // eslint-disable-next-line jsx-a11y/no-redundant-roles -- Safari drops the role of a list with no markers
    <ul ref={list} role="list" className={className}>
      {cards.map(({ id, item, leaving, entering }) => (
        <li
          key={id}
          data-glide-id={id}
          className={leaving ? 'motion-leave' : entering ? 'motion-enter' : undefined}
          inert={leaving}
          aria-hidden={leaving || undefined}
        >
          {children(item)}
        </li>
      ))}
    </ul>
  );
}
