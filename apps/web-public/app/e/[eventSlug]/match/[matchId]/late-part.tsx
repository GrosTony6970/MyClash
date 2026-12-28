'use client';

import dynamic from 'next/dynamic';
import { Suspense, useState } from 'react';
import * as Sentry from '@sentry/nextjs';
import type { FinishedBoutProps } from './finished-bout';

/** What stands in the place of a late part that did not come: the page as it was, without Play. */
const Nothing = () => null;

/**
 * Its file can fail to come: poor wifi in the hall as the bout ends, or a new version of the site. The error of
 * a lazy part goes to the page's error card, which would take the final score away. So it is caught here, and
 * reported. A lazy part that failed stays so while the browser's tab lives: it is made again for the next opening.
 */
const makeLate = () =>
  dynamic<FinishedBoutProps>(() =>
    import('./finished-bout').then(
      (late) => late.FinishedBout,
      (error: unknown) => {
        Sentry.captureException(error);
        latePart = makeLate();
        return Nothing;
      },
    ),
  );
let latePart = makeLate();

/**
 * The late part of a finished bout. The server draws it too, so Play is in the page's first paint; a live bout
 * asks for no file of it (1969).
 *
 * It needs a `Suspense` of its own: a bout that ends while its page is open loads it then, and without one the
 * page's loading screen would take the place of the whole page.
 */
export function LatePart(props: FinishedBoutProps) {
  // One and the same for as long as the page is open.
  const [Late] = useState(() => latePart);
  return (
    <Suspense>
      <Late {...props} />
    </Suspense>
  );
}
