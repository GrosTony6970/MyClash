'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * What a Share button shows after a press, and for how long. `shows`: the outcomes it says, in milliseconds.
 * Keep it out of the component: a new object at each render starts the time again.
 *
 * The race: a tap while the share sheet is open. The browser refuses a second
 * sheet, and not as "closed by the person", so that refusal would copy the link
 * and say "Copied!" under the sheet. A tap is ignored until the one before it
 * has its answer.
 *
 * Some versions of Safari on an iPhone never answer, and the button would be
 * dead until the page is loaded again. So a page that was hidden and is seen
 * again lets it go: she chose an app and came back. If the sheet were still
 * there, it would cover the button, and the browser refuses a second one.
 * An answer that comes after a newer tap says nothing. The limit: a silent
 * sheet closed without leaving the page holds the button until the page is
 * next hidden. A focus that comes back is no sign that the sheet is closed: on
 * a computer a click on the page gives it, under a sheet that may be open.
 *
 * The timer that ends a message belongs to the effect, not to the tap: React
 * may clean an effect up and set it up again while the button stays (Strict
 * Mode as the page wakes up, a hidden `<Activity>` shown again), and a timer
 * the tap started would be lost, leaving "Copied!" for good.
 */
export function useSharePress<Outcome extends string>(shows: Partial<Record<Outcome, number>>) {
  // A new object per tap: a second tap starts the message's time again.
  const [shown, setShown] = useState<{ outcome: Outcome } | null>(null);
  const underWay = useRef(false);
  const taps = useRef(0);

  useEffect(() => {
    const length = shown && shows[shown.outcome];
    if (!length) return;
    const hide = setTimeout(() => setShown(null), length);
    return () => clearTimeout(hide);
  }, [shown, shows]);

  useEffect(() => {
    const seenAgain = () => {
      if (document.visibilityState === 'visible') underWay.current = false;
    };
    document.addEventListener('visibilitychange', seenAgain);
    return () => document.removeEventListener('visibilitychange', seenAgain);
  }, []);

  const press = async (share: () => Promise<Outcome>) => {
    if (underWay.current) return;
    underWay.current = true;
    const tap = ++taps.current;
    const outcome = await share();
    if (tap !== taps.current) return;
    underWay.current = false;
    setShown({ outcome });
  };

  return { outcome: shown?.outcome ?? null, press };
}
