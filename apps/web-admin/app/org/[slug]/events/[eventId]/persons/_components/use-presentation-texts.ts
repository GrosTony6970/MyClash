import { useCallback, useEffect, useState } from 'react';
import { apiRequest, type ApiFailure } from '@myclash/api-client';
import type { PresentationTextRow } from '@myclash/types/presentation';

export interface PresentationTexts {
  /** Null until the first answer. A read that fails later leaves the rows it had. */
  rows: PresentationTextRow[] | null;
  failure: ApiFailure | null;
  /** Is there a list to open? Null until the first answer. */
  offered: boolean | null;
  reload: () => void;
}

/**
 * The Fighters' short texts for the big screen, as the server holds them (ruling 1825). Read again when
 * the roster is (`refreshKey`), since an entry may put somebody on the list. THE RACE: a reload while
 * a read is out drops that read, so an older list never lands over a newer one.
 */
export function usePresentationTexts(
  apiUrl: string,
  eventId: string,
  refreshKey: number,
): PresentationTexts {
  const [read, setRead] = useState<Pick<PresentationTexts, 'rows' | 'failure'>>({
    rows: null,
    failure: null,
  });
  const [asked, setAsked] = useState(0);
  const reload = useCallback(() => setAsked((n) => n + 1), []);

  useEffect(() => {
    const controller = new AbortController();
    void apiRequest<PresentationTextRow[]>(apiUrl, `/api/v1/events/${eventId}/presentation-texts`, {
      signal: controller.signal,
    }).then((answer) => {
      if (answer.ok) return setRead({ rows: answer.data, failure: null });
      if (answer.kind === 'aborted') return;
      // A member below editor opens this page too, and has no such list. It is no failure of theirs.
      if (answer.kind === 'unauthenticated' && answer.status === 403) {
        return setRead({ rows: [], failure: null });
      }
      setRead((before) => ({ rows: before.rows, failure: answer }));
    });
    return () => controller.abort();
  }, [apiUrl, eventId, refreshKey, asked]);

  const offered = read.failure ? true : read.rows && read.rows.length > 0;
  return { ...read, offered, reload };
}
