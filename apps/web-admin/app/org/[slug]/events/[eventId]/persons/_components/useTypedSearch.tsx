'use client';

import { useEffect, useState } from 'react';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '@/lib/api-url';
import { ReadFailed } from '@/components/ReadFailed';

/**
 * A search as the operator types, a quarter second after the last key. `path` is the search to
 * make, null when there is none. `rows` holds the last rows found while the next search runs.
 * `answered` is true only once the server said what matches THIS path: before that, or after a
 * failure, "no match" is not known, and a "create it" row would make a second one.
 */
export function useTypedSearch<Row>(path: string | null, failedText: string) {
  const { t } = useI18n();
  const apiUrl = getPublicApiUrl();
  const [answer, setAnswer] = useState<{ path: string; rows: Row[]; error: string | null }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (path === null) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the last rows belong to a search that is over
      setAnswer(undefined);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void apiRequest<Row[]>(apiUrl, path, { signal: controller.signal }).then((r) => {
        const error = r.ok ? null : failureMessage(r, t, failedText);
        // No message is the next key, which gave this search up.
        if (r.ok) setAnswer({ path, rows: r.data, error });
        else if (error) setAnswer({ path, rows: [], error });
      });
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [apiUrl, path, failedText, attempt, t]);

  const own = answer?.path === path ? answer : undefined;
  return {
    rows: answer?.rows ?? [],
    answered: own !== undefined && own.error === null,
    error: own?.error ?? null,
    retry: () => setAttempt((n) => n + 1),
  };
}

/** Where the rows of a search that failed would be. */
export function SearchFailed({ search }: { search: { error: string | null; retry: () => void } }) {
  if (!search.error) return null;
  return (
    <div className="mt-1">
      <ReadFailed message={search.error} onRetry={search.retry} />
    </div>
  );
}
