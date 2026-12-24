'use client';

import { useEffect, useRef } from 'react';
import { useI18n } from '@myclash/next-i18n/client';

/** What the Pools page shows: one round of one Tournament, by the names its reader knows. */
interface View {
  tournamentId: string;
  tournamentName: string;
  round: number;
  /** How many rounds the Tournament plays: one alone is never named. */
  rounds: number;
}

/** The view a render drew, as the functions of that render ask about it after an answer. */
export interface ShownView {
  /** `t1|2`: the view as one text, a new one for each Tournament and round. */
  key: string;
  /** Does the page still show it? */
  isShown: () => boolean;
  /** Starts a read of it. `keeps()`, asked once the answer is there: may it be painted? */
  startRead: () => () => boolean;
  /** `message`, after the name of its Tournament and round when the page shows another view by now. */
  said: (message: string) => string;
}

/**
 * THE RACE: Marie draws round 2, and the answer comes up to 18 seconds later (ruling 1089). Meanwhile she
 * opens round 1, or another Tournament. The function that waited belongs to the render she pressed in: what
 * it reads again, and what it says, are about that view and not about the one now shown.
 *
 * So a read is painted only over its own view. Of two reads of one view, the one that STARTED later wins:
 * an answer older than the one painted is dropped, as `conflict-checks.ts` does. An older answer that comes
 * first is painted, so a later read that fails does not empty the page.
 */
export function useShownView({ tournamentId, tournamentName, round, rounds }: View): ShownView {
  const { t } = useI18n();
  const key = `${tournamentId}|${round}`;
  const now = useRef({ key, started: 0, painted: 0 });
  // Called before the page's own load effect, so that its first read finds the view it reads.
  useEffect(() => {
    now.current.key = key;
  }, [key]);

  const isShown = () => now.current.key === key;
  return {
    key,
    isShown,
    startRead: () => {
      const at = ++now.current.started;
      return () => {
        if (!isShown() || at < now.current.painted) return false;
        now.current.painted = at;
        return true;
      };
    },
    said: (message) => {
      if (isShown()) return message;
      const named = rounds > 1 ? [t('organizer.pools.rounds.roundTab', { round })] : [];
      const where = [tournamentName, ...named].join(' · ');
      return t('organizer.pools.page.saidOfAnother', { where, message });
    },
  };
}
