'use client';

import { useI18n } from '@myclash/next-i18n/client';
import type { PoolRound } from '@myclash/types/tournament-format';

/**
 * "[ Round 1 ] [ Round 2 ]" over the Pools page's tabs (S2 part 2, Task 16; spec "Pools page").
 * Shown only when the Tournament has more than one pool round.
 */
export function RoundSwitch({
  rounds,
  round,
  onChoose,
}: {
  rounds: number;
  round: PoolRound;
  onChoose: (round: PoolRound) => void;
}) {
  const { t } = useI18n();
  if (rounds < 2) return null;
  const all = Array.from({ length: rounds }, (_, i) => (i + 1) as PoolRound);
  return (
    <nav aria-label={t('organizer.pools.rounds.switchAria')} className="mb-4 flex gap-2">
      {all.map((each) => (
        <button
          key={each}
          type="button"
          aria-current={each === round ? 'page' : undefined}
          onClick={() => onChoose(each)}
          className={[
            'rounded-full border px-3 py-1.5 text-sm font-medium transition-colors',
            each === round
              ? 'border-accent bg-accent text-accent-foreground'
              : 'border-border bg-surface text-foreground-secondary hover:border-accent',
          ].join(' ')}
        >
          {t('organizer.pools.rounds.roundTab', { round: each })}
        </button>
      ))}
    </nav>
  );
}
