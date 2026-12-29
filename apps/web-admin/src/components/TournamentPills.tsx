'use client';

import { useI18n } from '@myclash/next-i18n/client';
import { TournamentColorDot } from '@myclash/ui';

export interface TournamentPill {
  id: string;
  name: string;
  color?: string | null;
  /** A number shown in the pill, the roster's entrants. */
  count?: number;
}

/**
 * The row that picks which Tournament an Event page shows: the one look of it (ruling 1091). Each
 * pill is a button that stays pressed, not a tab: the page's own tabs sit above, and the row picks
 * what all of them show. It wraps to more lines, and a long name wraps in its pill, so it never
 * widens a phone's page. A page decides when to draw it, and which Tournaments it offers.
 */
export function TournamentPills({
  tournaments,
  chosen,
  onChoose,
}: {
  tournaments: readonly TournamentPill[];
  chosen: string;
  onChoose: (id: string) => void;
}) {
  const { t } = useI18n();
  return (
    <div
      role="group"
      aria-label={t('organizer.tournamentPills.label')}
      className="mb-4 flex flex-wrap gap-2"
    >
      {tournaments.map(({ id, name, color, count }) => {
        const active = id === chosen;
        return (
          <button
            key={id}
            type="button"
            aria-pressed={active}
            onClick={() => onChoose(id)}
            className={[
              'inline-flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-left text-sm font-medium transition-colors',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
              active
                ? 'border-accent bg-accent text-accent-foreground'
                : 'border-border bg-surface text-foreground-secondary hover:text-foreground',
            ].join(' ')}
          >
            <TournamentColorDot color={color} />
            <span className="min-w-0 break-words">{name}</span>
            {count !== undefined && <PillCount count={count} active={active} />}
          </button>
        );
      })}
    </div>
  );
}

function PillCount({ count, active }: { count: number; active: boolean }) {
  return (
    <span
      className={[
        'inline-flex h-5 min-w-[1.5rem] shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-semibold tabular-nums',
        active
          ? 'bg-accent-foreground/20 text-accent-foreground'
          : 'bg-border text-foreground-secondary',
      ].join(' ')}
    >
      {count}
    </span>
  );
}
