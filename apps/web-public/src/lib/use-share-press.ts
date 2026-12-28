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
 * The timer that ends a message belongs to the effect, not to the tap: React
 * may clean an effect up and set it up again while the button stays (Strict
 * Mode as the page wakes up, a hidden `<Activity>` shown again), and a timer
 * the tap started would be lost, leaving "Copied!" for good.
 */
export function useSharePress<Outcome extends string>(shows: Partial<Record<Outcome, number>>) {
  // A new object per tap: a second tap starts the message's time again.
  const [shown, setShown] = useState<{ outcome: Outcome } | null>(null);
  const underWay = useRef(false);

  useEffect(() => {
    const length = shown && shows[shown.outcome];
    if (!length) return;
    const hide = setTimeout(() => setShown(null), length);
    return () => clearTimeout(hide);
  }, [shown, shows]);

  const press = async (share: () => Promise<Outcome>) => {
    if (underWay.current) return;
    underWay.current = true;
    const outcome = await share();
    underWay.current = false;
    setShown({ outcome });
  };

  return { outcome: shown?.outcome ?? null, press };
}
