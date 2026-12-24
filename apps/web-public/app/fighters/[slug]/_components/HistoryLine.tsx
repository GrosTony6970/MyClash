'use client';

import type { MouseEvent } from 'react';
import Link from 'next/link';
import { Button } from '@myclash/ui';
import { useI18n } from '@myclash/next-i18n/client';
import { historyBoutHref, historyDay } from '@/lib/fighter-history';

/** One bout of a fighter's public history (`GET fighters/:slug/matches`). */
export interface HistoryMatch {
  id: string;
  matchScheduledAt: string | null;
  eventId: string;
  eventName: string;
  eventSlug: string;
  eventDate: string;
  tournamentId: string;
  tournamentName: string;
  weapon: string;
  opponentName: string;
  /** The opponent's public page; null when it does not answer. An older API sends none. */
  opponentSlug?: string | null;
  ourScore: number;
  opponentScore: number;
  /** Null while the bout is not finished: no W, D or L until it has a result. */
  outcome: 'win' | 'loss' | 'draw' | null;
  status: string;
}

const LINE =
  'flex min-w-0 items-center sm:flex-1 justify-between gap-3 rounded-xl border border-border bg-background px-4 py-3';

/**
 * A line opens its bout's page; one with no page to open stays plain. Beside it (under it on a phone,
 * where the line needs the width), never inside the link, "Meetings" opens the bouts of the two: only
 * for an opponent whose public page answers.
 */
export function HistoryLine({
  match,
  slug,
  onMeetings,
}: {
  match: HistoryMatch;
  /** The fighter whose history this is. */
  slug: string;
  onMeetings: (opponentSlug: string, opened: HTMLButtonElement) => void;
}) {
  const { t } = useI18n();
  const href = historyBoutHref(match, slug);
  const { opponentSlug } = match;
  return (
    <div
      data-testid="history-line"
      className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2"
    >
      {href ? (
        <Link
          href={href}
          className={`${LINE} transition-colors hover:border-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40`}
        >
          <LineContent match={match} />
        </Link>
      ) : (
        <div className={LINE}>
          <LineContent match={match} />
        </div>
      )}
      {opponentSlug && (
        <Button
          variant="outline"
          size="sm"
          className="min-h-11 shrink-0 self-end sm:self-auto"
          aria-label={t('publicApp.headToHead.meetingsWith', { name: match.opponentName })}
          onClick={(event: MouseEvent<HTMLButtonElement>) =>
            onMeetings(opponentSlug, event.currentTarget)
          }
        >
          {t('publicApp.headToHead.meetings')}
        </Button>
      )}
    </div>
  );
}

const RESULT_INK = {
  win: 'bg-success/15 text-success',
  draw: 'bg-warning/15 text-warning',
  loss: 'bg-danger/15 text-danger',
};

function LineContent({ match }: { match: HistoryMatch }) {
  const { t, locale } = useI18n();
  const day = historyDay(match.eventDate, locale);
  const letter = {
    win: t('publicApp.fighterProfile.formWinShort'),
    draw: t('publicApp.fighterProfile.formDrawShort'),
    loss: t('publicApp.fighterProfile.formLossShort'),
  };
  return (
    <>
      <span className="min-w-0 break-words">
        <span className="block text-sm font-medium text-foreground">
          {match.opponentName || '—'}
        </span>
        <span className="block text-xs text-muted">
          {match.eventName || match.tournamentName}
          {match.weapon ? ` · ${match.weapon}` : ''}
          {day ? ` · ${day}` : ''}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-2">
        {match.outcome !== null && (
          <span
            className={`rounded-full px-2 py-0.5 text-xs font-bold ${RESULT_INK[match.outcome]}`}
          >
            {letter[match.outcome]}
          </span>
        )}
        <span className="font-mono text-sm font-bold tabular-nums text-foreground">
          {match.ourScore}-{match.opponentScore}
        </span>
      </span>
    </>
  );
}
