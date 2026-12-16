'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { BRACKET_SIZE_CHOICES, POOL_SIZES, formatUses } from '@myclash/types/tournament-format';
import { goOnOf } from './format-words';
import type { TournamentFormatState } from './useTournamentFormat';

const FIELD = 'flex flex-wrap items-center gap-3 text-sm text-foreground-secondary';
const BOX = 'w-24 rounded-md border border-border px-3 py-1.5 text-sm';

/**
 * What "Generate pools" and "Generate bracket" start from (S3, the spec's "My calls" 1): the pool
 * size for a format with Pools, the bracket size for one with a bracket. Empty is the page's own.
 * The bracket size is one "Generate bracket" takes (`BRACKET_SIZE_CHOICES`). A pool size out of its
 * bounds is said before the save (`formatIssues`), not here: a half-typed "1" of "12" stays typed.
 */
export function SizeFields({ state }: { state: TournamentFormatState }) {
  const { t } = useI18n();
  const { format } = state;
  const uses = formatUses(format);
  if (!uses.pools && !uses.bracket) return null;
  return (
    <div className="space-y-2">
      {uses.pools && (
        <label className={FIELD}>
          {t('organizer.tournaments.formatCards.size.pool')}
          <input
            type="number"
            min={POOL_SIZES.min}
            max={POOL_SIZES.max}
            value={format.poolSize ?? ''}
            onChange={(e) => {
              const typed = goOnOf(e.target.value);
              if (typed !== undefined) state.set({ ...format, poolSize: typed });
            }}
            className={BOX}
          />
          <span className="text-xs text-muted">
            {t('organizer.tournaments.formatCards.size.poolHelp')}
          </span>
        </label>
      )}
      {uses.bracket && <BracketSize state={state} />}
    </div>
  );
}

/** The bracket size, among those "Generate bracket" takes; Auto is the page's own. */
function BracketSize({ state }: { state: TournamentFormatState }) {
  const { t } = useI18n();
  const { format } = state;
  return (
    <label className={FIELD}>
      {t('organizer.tournaments.formatCards.size.bracket')}
      <select
        value={format.bracketSize ?? ''}
        onChange={(e) => {
          const picked = e.target.value === '' ? null : Number(e.target.value);
          state.set({ ...format, bracketSize: picked });
        }}
        className={BOX}
      >
        <option value="">{t('organizer.bracketPage.autoOption')}</option>
        {BRACKET_SIZE_CHOICES.map((size) => (
          <option key={size} value={size}>
            {size}
          </option>
        ))}
      </select>
      <span className="text-xs text-muted">
        {t('organizer.tournaments.formatCards.size.bracketHelp')}
      </span>
    </label>
  );
}
