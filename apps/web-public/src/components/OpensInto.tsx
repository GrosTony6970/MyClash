import { ViewTransition, type ReactNode } from 'react';

/**
 * A card opens into its page (moment 5 of the motion layer): a tapped card grows into the top block of
 * the page that it opens. This file names the pair, on the card and on the page.
 *
 * Only a link that carries `OPENING` plays it. The name alone would also play when the page's content
 * takes the place of its loading box, and on a page opened by its address. One name is on a page once:
 * React refuses two.
 */

export type OpeningKind = 'bout' | 'tournament' | 'fighter';

const TYPE = 'opening';

/** The `transitionTypes` of the card's link. */
export const OPENING = [TYPE];

/** `id`: a bout's id, the slug of a Tournament or of a fighter — what the page's address holds. */
export const openingName = (kind: OpeningKind, id: string) => `open-${kind}-${id}`;

export function OpensInto({
  kind,
  id,
  children,
}: {
  kind: OpeningKind;
  id: string;
  /** One element: the browser takes its picture. */
  children: ReactNode;
}) {
  return (
    <ViewTransition
      name={openingName(kind, id)}
      share={{ [TYPE]: 'motion-open', default: 'none' }}
      default="none"
      enter="none"
      exit="none"
      update="none"
    >
      {children}
    </ViewTransition>
  );
}
