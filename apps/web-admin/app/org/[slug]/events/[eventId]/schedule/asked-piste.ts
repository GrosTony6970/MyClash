import { useEffect, useRef } from 'react';

/** The schedule, open on one piste: where a late one is moved ("+N", "Running late"). */
export const pisteInSchedule = (slug: string, eventId: string, liceId: string) =>
  `/org/${slug}/events/${eventId}/schedule?piste=${encodeURIComponent(liceId)}`;

/** The id of a piste's heading, in both views of the board. */
export const pisteHeadId = (liceId: string) => `piste-head-${liceId}`;

/**
 * Brings the piste of the link into view once its heading is drawn, and once only: the board draws
 * again at each change, and must not pull the organiser back.
 */
export function useAskedPiste(asked: string | null, pistes: ReadonlyArray<{ id: string }>) {
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current || !asked) return;
    const heading = document.getElementById(pisteHeadId(asked));
    if (!heading) return;
    shown.current = true;
    heading.scrollIntoView({ block: 'nearest', inline: 'center' });
  }, [asked, pistes]);
}
