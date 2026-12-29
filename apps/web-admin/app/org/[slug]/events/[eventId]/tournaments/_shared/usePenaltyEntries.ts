'use client';

import { useEffect, useState } from 'react';
import { apiRequest, failureMessage } from '@myclash/api-client';
import { useI18n } from '@myclash/next-i18n/client';
import { comparePenaltyEntries } from '@myclash/types';
import { getPublicApiUrl } from '@/lib/api-url';

const apiUrl = getPublicApiUrl();

export interface PenaltyEntry {
  id: string;
  ref_number: string;
  short_name: string;
  group_number: number;
  sanctions: string[];
}

/**
 * The Tournament's penalty list in force, sorted as a person reads it (`comparePenaltyEntries`):
 * the quick-pick pins of the Scoring pad tab, and the penalty a protest past the limit offers.
 * `read` is true once the list answered: a stored ref it lacks is then
 * missing, not merely unknown. `error` is why it did not answer.
 */
export function usePenaltyEntries(tournamentId: string): {
  entries: PenaltyEntry[];
  read: boolean;
  error: string | null;
  retry: () => void;
} {
  const { t } = useI18n();
  const [entries, setEntries] = useState<PenaltyEntry[]>([]);
  const [read, setRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    void apiRequest<{ penalty_ruleset_entries?: PenaltyEntry[] }>(
      apiUrl,
      `/api/v1/tournaments/${tournamentId}/penalty-ruleset`,
    ).then((r) => {
      const list = [...(r.ok ? (r.data.penalty_ruleset_entries ?? []) : [])];
      list.sort(comparePenaltyEntries);
      setEntries(list);
      setRead(r.ok);
      setError(
        r.ok
          ? null
          : failureMessage(r, t, t('organizer.tournaments.settings.quickPenaltiesUnread')),
      );
    });
  }, [tournamentId, attempt, t]);

  return { entries, read, error, retry: () => setAttempt((n) => n + 1) };
}
