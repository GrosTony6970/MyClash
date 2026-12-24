'use client';

import Link from 'next/link';
import type { HeadToHeadLine, HeadToHeadShown } from '@myclash/types/head-to-head';
import { useI18n } from '@myclash/next-i18n/client';
import { EventKindBadge, StatusBadge, type Translator } from '@myclash/ui';
import { boutPageHref } from '@/lib/bout-page';
import { historyDay } from '@/lib/fighter-history';

/**
 * "Have these two met before, and who won?": how many times, who won, and each bout. The one block
 * for a bout's page and for a fighter's history. What counts is the server's (rulings 1740, 1741):
 * a forfeit given before the bout, and a club bout, are listed with their mark and not counted.
 */
export function HeadToHeadBlock({
  answer,
  returnTo,
  thisBoutId,
}: {
  answer: HeadToHeadShown;
  /** The page a line's bout comes back to. */
  returnTo: string;
  /** The bout whose page this is: marked, and no link. Left out in a history. */
  thisBoutId?: string;
}) {
  const { t } = useI18n();
  return (
    <>
      <h2 className="text-sm font-semibold text-foreground">
        {headingOf(answer, thisBoutId !== undefined, t)}
      </h2>
      {answer.count.meetings > 0 && (
        <p className="mt-1 text-sm text-foreground-secondary">{countLine(answer, t)}</p>
      )}
      {answer.lines.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {answer.lines.map((line) => (
            <li key={line.matchId} data-testid="head-to-head-line">
              <Line
                line={line}
                names={answer}
                href={
                  line.matchId === thisBoutId
                    ? null
                    : boutPageHref(line.eventSlug, line.matchId, returnTo)
                }
              />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/**
 * The count is of the counted bouts, so with none it says why the list below is not empty: two who
 * fought at their club only did fight each other.
 */
export function headingOf(
  { count, lines }: HeadToHeadShown,
  onABout: boolean,
  t: Translator,
): string {
  if (count.meetings === 1) return t('publicApp.headToHead.metOnce');
  if (count.meetings > 1) return t('publicApp.headToHead.met', { count: count.meetings });
  if (lines.some((line) => line.fought)) return t('publicApp.headToHead.clubOnly');
  if (lines.length === 0) {
    // A history lists a bout in play too: the two may be fighting now.
    return t(onABout ? 'publicApp.headToHead.firstMeeting' : 'publicApp.headToHead.noneFinished');
  }
  return t('publicApp.headToHead.notFought');
}

/** "Martin 1 · Dupont 1", then the draws and the double losses when there is one. */
function countLine({ nameA, nameB, count }: HeadToHeadShown, t: Translator): string {
  const { winsA, winsB, draws, doubleLosses } = count;
  const parts = [t('publicApp.headToHead.wins', { nameA, winsA, nameB, winsB })];
  if (draws === 1) parts.push(t('publicApp.headToHead.oneDraw'));
  if (draws > 1) parts.push(t('publicApp.headToHead.draws', { count: draws }));
  if (doubleLosses === 1) parts.push(t('publicApp.headToHead.oneDoubleLoss'));
  if (doubleLosses > 1) parts.push(t('publicApp.headToHead.doubleLosses', { count: doubleLosses }));
  return parts.join(' · ');
}

const LINE =
  'flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-background px-3 py-2';

type Names = Pick<HeadToHeadShown, 'nameA' | 'nameB'>;

/** One bout: its Event and its day, then its marks, its score and who won. */
function Line({
  line,
  names,
  href,
}: {
  line: HeadToHeadLine;
  names: Names;
  /** Null on the bout whose page this is. */
  href: string | null;
}) {
  const { locale } = useI18n();
  const content = (
    <>
      <span className="min-w-0 break-words">
        <span className="block text-sm font-medium text-foreground">
          {line.eventName} · {line.tournamentName}
        </span>
        <span className="block text-xs text-muted">
          {[line.weapon, historyDay(line.eventDate, locale)].filter(Boolean).join(' · ')}
        </span>
      </span>
      <Result line={line} names={names} thisBout={href === null} />
    </>
  );
  if (href === null) return <div className={LINE}>{content}</div>;
  return (
    <Link
      href={href}
      className={`${LINE} transition-colors hover:border-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40`}
    >
      {content}
    </Link>
  );
}

/** "4–6 Dupont", or "forfeit" with no score, after the marks of the line. */
function Result({
  line,
  names,
  thisBout,
}: {
  line: HeadToHeadLine;
  names: Names;
  thisBout: boolean;
}) {
  const { t } = useI18n();
  const result = {
    a: names.nameA,
    b: names.nameB,
    draw: t('publicApp.headToHead.draw'),
    double_loss: t('publicApp.headToHead.doubleLoss'),
  }[line.result];
  const marks = [
    thisBout && t('publicApp.headToHead.thisBout'),
    !line.fought && t('publicApp.headToHead.forfeit'),
  ].filter((mark) => mark !== false);
  return (
    <span className="flex max-w-1/2 shrink-0 flex-wrap items-center justify-end gap-x-2 gap-y-1">
      {marks.map((mark) => (
        <StatusBadge key={mark} semantic="archived" surface="light" size="sm">
          {mark}
        </StatusBadge>
      ))}
      {line.club && (
        <EventKindBadge
          kind="club"
          label={t('publicApp.eventKind.clubBadge')}
          title={t('publicApp.eventKind.clubBadgeHelp')}
        />
      )}
      {line.fought && (
        <>
          <span className="font-mono text-sm font-bold tabular-nums text-foreground">
            {line.scoreA}–{line.scoreB}
          </span>
          <span className="min-w-0 text-right text-xs break-words text-foreground-secondary">
            {result}
          </span>
        </>
      )}
    </span>
  );
}
