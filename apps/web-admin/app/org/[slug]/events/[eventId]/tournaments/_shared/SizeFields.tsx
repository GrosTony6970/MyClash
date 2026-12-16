'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { BRACKET_SIZES, POOL_SIZES, formatUses } from '@myclash/types/tournament-format';
import { goOnOf } from './format-words';
import type { TournamentFormatState } from './useTournamentFormat';

/**
 * What "Generate pools" and "Generate bracket" start from (S3, the spec's "My calls" 1): the pool
 * size for a format with Pools, the bracket size for one with a bracket. Empty is the page's own. A
 * size out of its bounds is said before the save (`formatIssues`), not here: a half-typed "1" of
 * "12" must stay typed.
 */
export function SizeFields({ state }: { state: TournamentFormatState }) {
  const { t } = useI18n();
  const { format } = state;
  const uses = formatUses(format);
  if (!uses.pools && !uses.bracket) return null;
  return (
    <div className="space-y-2">
      {uses.pools && (
        <SizeInput
          label={t('organizer.tournaments.formatCards.size.pool')}
          help={t('organizer.tournaments.formatCards.size.poolHelp')}
          size={format.poolSize}
          bounds={POOL_SIZES}
          onChange={(poolSize) => state.set({ ...format, poolSize })}
        />
      )}
      {uses.bracket && (
        <SizeInput
          label={t('organizer.tournaments.formatCards.size.bracket')}
          help={t('organizer.tournaments.formatCards.size.bracketHelp')}
          size={format.bracketSize}
          bounds={BRACKET_SIZES}
          onChange={(bracketSize) => state.set({ ...format, bracketSize })}
        />
      )}
    </div>
  );
}

function SizeInput({
  label,
  help,
  size,
  bounds,
  onChange,
}: {
  label: string;
  help: string;
  size: number | null;
  bounds: { min: number; max: number };
  onChange: (size: number | null) => void;
}) {
  return (
    <label className="flex flex-wrap items-center gap-3 text-sm text-foreground-secondary">
      {label}
      <input
        type="number"
        min={bounds.min}
        max={bounds.max}
        value={size ?? ''}
        onChange={(e) => {
          const typed = goOnOf(e.target.value);
          if (typed !== undefined) onChange(typed);
        }}
        className="w-24 rounded-md border border-border px-3 py-1.5 text-sm"
      />
      <span className="text-xs text-muted">{help}</span>
    </label>
  );
}
