'use client';

/**
 * My Schedule — T-805
 * Route: /e/[eventSlug]/my-schedule
 *
 * AC:
 *   ✓ Day filter (Sat/Sun)
 *   ✓ Conflicts visually flagged (red border, "Conflicts with X")
 *   ✓ Referee role shown on referee items
 *   ✓ What is on now and what is next are marked; what is over folds away (UX U39)
 *   ✓ "Show all": the whole of the Fighter's Pools, their own bouts marked (ruled 2026-12-25)
 */

import { useEffect, useState, type ReactNode } from 'react';
import { fetchMe } from '@myclash/api-client';
import { getPublicApiUrl } from '@/lib/api-url';
import { boutPageHref } from '@/lib/bout-page';
import { BackLink } from '@/components/BackLink';
import { NotFoundCard } from '@/components/NotFoundCard';
import { WholePage } from '@/components/WholePage';
import { ClashCheckNotice } from '@/components/me/ClashCheckNotice';
import {
  detectConflicts,
  dutyTimed,
  fightItems,
  spreadBlockConflicts,
  uncheckedCount,
  workshopTimed,
  type TimedItem,
} from '@/components/me/conflicts';
import { CANCELLED_TEXT, CancelledBadge } from '@/components/workshops/session-cancelled';
import type { PersonSchedule, RefereeSlot, ScheduleMatch } from '@/components/me/types';
import { scheduleWorkshops, type ScheduleWorkshop } from '@/components/me/schedule-model';
import { WorkshopRoleChip } from '@/components/me/WorkshopRoleChip';
import { DEFAULT_EVENT_TIMEZONE, formatInZone, localeToBcp47, type AppLocale } from '@myclash/time';
import { isLiveStatus } from '@myclash/types';
// A duel bout's duels won, any other bout's scores (slice 6, call 37).
import { boardOf } from '@myclash/types/screen-board';
import { useClientClock } from '@myclash/ui';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useI18n } from '@myclash/next-i18n/client';
import {
  dayChipLabel,
  dayHeading,
  eventDay,
  eventDays,
  onEventDay,
  shownDay,
} from './schedule-days';
import { PoolBoutLines, WholePoolsNotice } from './PoolBoutLines';
import { ScheduleNotShown, type NotShownReason } from './ScheduleNotShown';
import { dayNow, type ScheduleItem } from './schedule-now';
import { ScoreLine } from './ScoreLine';
import { poolTournaments, useWholePools } from './use-whole-pools';
import { endGuestSession } from '@/lib/phone-alerts';
import { ScheduleUpdatedBadge } from '@/components/me/ScheduleUpdatedBadge';
import { useMySchedule } from '@/components/me/use-my-schedule';
import { useUnknownCaller } from '@/components/me/use-unknown-caller';
import { refereeRoleLabel } from '@/components/me/referee-role';

type TranslateFn = (key: string, vars?: Record<string, string | number>) => string;

/**
 * The side that won, from the server's `outcome` (the viewer's view, decided from the
 * recorded winner). Never from the numbers: a forfeit can be won on the lower score.
 * A copy cached before the API sent `outcome` names no winner.
 */
function winnerSide(match: ScheduleMatch): 'red' | 'blue' | null {
  if (match.outcome !== 'win' && match.outcome !== 'loss') return null;
  const mine = match.isRed ? 'red' : 'blue';
  const theirs = match.isRed ? 'blue' : 'red';
  return match.outcome === 'win' ? mine : theirs;
}

const RESULT_PILL = {
  win: { key: 'publicApp.mySchedule.won', tone: 'bg-success/15 text-success' },
  // Grey, not red: a red pill beside a red score would read as "the red side".
  loss: { key: 'publicApp.mySchedule.lost', tone: 'bg-foreground/10 text-foreground-secondary' },
  draw: { key: 'publicApp.mySchedule.draw', tone: 'bg-warning/15 text-warning' },
} as const;

/** "Won" / "Lost" / "Draw" beside a finished bout's score. No `outcome`, no pill. */
function ResultPill({ outcome }: { outcome: ScheduleMatch['outcome'] }): ReactNode {
  const { t } = useI18n();
  if (!outcome) return null;
  const pill = RESULT_PILL[outcome];
  return (
    <span
      className={`ml-2 inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${pill.tone}`}
    >
      {t(pill.key)}
    </span>
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function getTime(item: ScheduleItem): number {
  const t = item.time;
  return t ? new Date(t).getTime() : Infinity;
}

const codeOf = (item: ScheduleItem): string =>
  item.kind === 'match' || item.kind === 'poolBout' ? item.data.roundCode : '';

/** Soonest first; the bouts of one time, and those with none yet, in the order of their codes. */
function byTimeThenCode(a: ScheduleItem, b: ScheduleItem): number {
  const [at, bt] = [getTime(a), getTime(b)];
  if (at !== bt) return at - bt;
  return codeOf(a).localeCompare(codeOf(b), 'en', { numeric: true });
}

/** A time on the EVENT's clock: the phone of a fighter who travelled may be on another. */
function formatTime(iso: string | null, tz: string, t: TranslateFn, locale: AppLocale): string {
  if (!iso) return t('publicApp.mySchedule.tbd');
  return formatInZone(iso, tz, { hour: '2-digit', minute: '2-digit' }, localeToBcp47(locale));
}

/** What the person is there for: another Fighter's bout clashes with nothing of theirs. */
type OwnItem = Exclude<ScheduleItem, { kind: 'poolBout' }>;
const isOwn = (item: ScheduleItem): item is OwnItem => item.kind !== 'poolBout';
/** A duty or a workshop — the items that are not bouts. */
type OtherItem = Exclude<OwnItem, { kind: 'match' }>;

const matchKey = (match: ScheduleMatch): string => `match-${match.id}`;

/**
 * Every commitment on the page as a timed item: the bouts AND their blocks (a
 * fighter is busy for the whole Pool, Swiss phase, and bracket until out), each
 * bout named by its block, the duties, the workshops. An item whose
 * end is unknown takes no part: a bout ends at its planned length, or at the
 * API's fallback end when it has none, and a duty at the end the API works out. This page used to call two starts less than five
 * minutes apart a clash, which flagged back-to-back bouts and missed a Workshop
 * running over a bout an hour into it. In time order, so each card lists what it
 * clashes with in the order the day runs.
 */
function timedItems(
  matches: ScheduleMatch[],
  others: OtherItem[],
  spans: Pick<PersonSchedule, 'poolSpans' | 'phaseSpans'>,
  t: TranslateFn,
): TimedItem[] {
  return [
    ...fightItems({ matches, ...spans }, matchKey, t),
    ...others.flatMap((item) => {
      const key = itemKey(item);
      const label = itemLabel(item, t);
      const timed =
        item.kind === 'referee'
          ? dutyTimed(key, label, item.data)
          : workshopTimed(key, label, item.data);
      return timed ? [timed] : [];
    }),
  ].sort((a, b) => a.startMs - b.startMs);
}

/** What a duty is called: its Match's label, or its Pool's name for a whole-Pool duty. */
function dutyName(slot: RefereeSlot): string {
  return slot.roundCode || (slot.poolName ?? '');
}

function itemKey(item: ScheduleItem): string {
  if (item.kind === 'match') return matchKey(item.data);
  if (item.kind === 'poolBout') return `pool-bout-${item.data.matchId}`;
  if (item.kind === 'referee') return `ref-${item.data.id}`;
  return item.data.key;
}

/** The page's cards, as the clash check counts the ones it cannot see. A cancelled session will
 *  not run: nothing for the check to miss (ruling 529). */
const cardsOf = (items: OwnItem[]) =>
  items.map((item) => ({
    key: itemKey(item),
    time: item.kind === 'workshop' && item.data.sessionCancelled ? null : item.time,
  }));

function itemLabel(item: OtherItem, t: TranslateFn): string {
  if (item.kind === 'referee')
    return t('publicApp.mySchedule.refereeLabel', { match: dutyName(item.data) });
  return item.data.workshopName;
}

const NO_MATCHES: ScheduleMatch[] = [];

// ── Component ─────────────────────────────────────────────────────────────────

/** The mark stands above the states: the server draws the spinner alone, and that page is a good one. */
export default function MySchedulePage() {
  return (
    <>
      <WholePage />
      <MySchedule />
    </>
  );
}

function MySchedule() {
  const { t, locale } = useI18n();
  const params = useParams<{ eventSlug: string }>();
  const { eventSlug } = params;
  const apiUrl = getPublicApiUrl();

  // The schedule, the phone's copy of it, or why there is none: ONE reader (`useMySchedule`).
  const mine = useMySchedule<PersonSchedule>(eventSlug);
  const [tappedDay, setTappedDay] = useState<string>('all');
  const [allAsked, setAllAsked] = useState(false);
  const ownMatches = mine.schedule?.matches ?? NO_MATCHES;
  // Only for somebody with a Pool: there is nothing more to show to the others, nor to somebody whose
  // Pools went away while the page was open.
  const hasPool = poolTournaments(ownMatches).length > 0;
  const showAll = allAsked && hasPool;
  const pools = useWholePools(eventSlug, ownMatches, {
    shown: showAll,
    readAt: mine.updatedAt,
  });
  // Guest sessions get a persistent banner: claim upgrade + end-session.
  const [isGuest, setIsGuest] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void fetchMe(apiUrl, { signal: controller.signal }).then((result) => {
      if (result.ok) setIsGuest(result.data.type === 'guest');
    });
    return () => controller.abort();
  }, [apiUrl]);

  const { nowMs, simulated } = useClientClock(apiUrl);

  const signedOut = mine.state === 'signedOut';
  const unknown = useUnknownCaller(signedOut);

  const reason: NotShownReason | null = signedOut
    ? unknown
    : mine.state === 'failed'
      ? 'failed'
      : null;
  if (reason) {
    return <ScheduleNotShown reason={reason} eventSlug={eventSlug} onRetry={mine.retry} />;
  }
  // A draft or test Event hidden from this visitor, as its other pages are (ruling 2026-10-16).
  // The read already renewed a lapsed login, so the card has none to renew.
  if (mine.state === 'notFound') return <NotFoundCard renewLogin={false} />;
  const schedule = mine.schedule;
  if (!schedule) {
    return (
      <main id="main-content" className="flex min-h-screen items-center justify-center">
        <span className="w-8 h-8 border-2 border-muted border-t-transparent rounded-full animate-spin" />
      </main>
    );
  }

  // Build unified item list
  const allItems: ScheduleItem[] = [
    ...schedule.matches.map((m): ScheduleItem => ({
      kind: 'match',
      data: m,
      time: m.scheduledAt,
    })),
    ...schedule.refereeSlots.map((r): ScheduleItem => ({
      kind: 'referee',
      data: r,
      time: r.scheduledAt ?? r.startsAt,
    })),
    // Taught and booked sessions alike; one taught and booked shows once, as taught.
    ...scheduleWorkshops(schedule).map((w): ScheduleItem => ({
      kind: 'workshop',
      data: w,
      time: w.sessionStart,
    })),
    ...pools.bouts.map((bout): ScheduleItem => ({
      kind: 'poolBout',
      data: bout,
      time: bout.scheduledAt,
    })),
  ];

  // The chips, the filter and the headings below read a day one way: `schedule-days.ts`.
  const tz = schedule.timezone ?? DEFAULT_EVENT_TIMEZONE;
  const days = eventDays(allItems, tz);
  const dayFilter = shownDay(tappedDay, days);
  const filtered = onEventDay(allItems, dayFilter, tz);

  // Sort by time
  const sorted = [...filtered].sort(byTimeThenCode);

  // Conflict detection: overlapping windows, among the items whose end is known.
  // A Pool's clashes show on every bout of that Pool.
  const shownMatches = sorted.flatMap((item) => (item.kind === 'match' ? [item.data] : []));
  const own = sorted.filter(isOwn);
  const others = own.filter((item): item is OtherItem => item.kind !== 'match');
  // A copy the phone kept before the API sent the blocks has none: no block clash to show.
  const timed = timedItems(shownMatches, others, schedule, t);
  const conflicts = spreadBlockConflicts(
    detectConflicts(timed),
    { matches: shownMatches },
    matchKey,
  );

  // Group by day, on the EVENT's clock.
  const byDay = new Map<string, ScheduleItem[]>();
  for (const item of sorted) {
    const day = item.time ? eventDay(item.time, tz) : 'unscheduled';
    const arr = byDay.get(day) ?? [];
    arr.push(item);
    byDay.set(day, arr);
  }

  const isEmpty = sorted.length === 0;
  const { live, next, finished } = dayNow(sorted, nowMs, simulated);

  const cardOf = (item: ScheduleItem) => {
    const key = itemKey(item);
    const itemConflicts = conflicts.get(key) ?? [];
    const hasConflict = itemConflicts.length > 0;

    return (
      <ScheduleCard
        key={key}
        href={cardHref(item, eventSlug)}
        className={`border-2 rounded-xl px-4 py-3 text-sm ${cardTone(item, hasConflict)}`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex-1">
            <WhenAndWhere
              item={item}
              time={formatTime(item.time, tz, t, locale)}
              markOwn={showAll}
            />
            {item.kind === 'match' && <OwnBoutLines match={item.data} />}

            {item.kind === 'poolBout' && <PoolBoutLines bout={item.data} />}

            {item.kind === 'referee' && <DutyLines slot={item.data} />}

            {item.kind === 'workshop' && <WorkshopLines workshop={item.data} />}

            {/* Conflict warning */}
            {hasConflict && (
              <p className="text-xs text-danger mt-1 font-medium">
                {t('publicApp.mySchedule.conflictsWith', {
                  items: itemConflicts.join(', '),
                })}
              </p>
            )}
          </div>

          <NowBadge item={item} live={live.has(item)} next={item === next} />
        </div>
      </ScheduleCard>
    );
  };

  return (
    <main id="main-content" className="px-4 py-6 max-w-lg mx-auto">
      <BackLink
        href={`/e/${eventSlug}/home`}
        label={t('publicApp.eventHome.backToHome')}
        className="mb-4"
      />
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <h1
          className="font-display font-bold text-2xl sm:text-3xl"
          style={{ fontFamily: 'var(--font-display)', color: 'var(--color-accent)' }}
        >
          {t('publicApp.mySchedule.title')}
        </h1>

        {hasPool && (
          <button
            onClick={() => setAllAsked((all) => !all)}
            className="text-xs border border-border rounded-lg px-3 py-1.5 text-foreground-secondary hover:border-muted transition-colors"
          >
            {showAll ? t('publicApp.mySchedule.focusOnMe') : t('publicApp.mySchedule.showAll')}
          </button>
        )}
      </div>

      <ClashCheckNotice count={uncheckedCount(cardsOf(own), timed)} />

      {mine.updatedAt != null && (
        <ScheduleUpdatedBadge updatedAt={mine.updatedAt} offline={mine.offline} tz={tz} />
      )}

      {/* The pass hangs off this page rather than /me because /me is
          claimed-only, and most participants at a real event are guests. This
          page already serves both identities, so it is the one door both can
          reach. */}
      <Link
        href={`/e/${eventSlug}/pass`}
        className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm font-semibold text-foreground hover:border-muted transition-colors"
      >
        <span>{t('publicApp.pass.link')}</span>
        <span aria-hidden="true">›</span>
      </Link>

      {/* Guest-session banner: this device follows the event without an
          account — offer the permanent upgrade (claim) + explicit logout
          (DELETE /guest-sessions/me, previously unreachable from any UI). */}
      {isGuest && (
        <div className="mb-4 rounded-xl border border-dashed border-border bg-background px-4 py-3 text-sm text-foreground-secondary">
          <p>{t('publicApp.mySchedule.guestBanner')}</p>
          <div className="mt-2 flex flex-wrap gap-3">
            <Link
              href={`/e/${eventSlug}/claim?personId=${schedule.personId}&next=${encodeURIComponent(`/e/${eventSlug}`)}`}
              className="font-semibold underline hover:no-underline"
            >
              {t('publicApp.mySchedule.guestClaimLink')}
            </Link>
            <button
              type="button"
              onClick={() => void endGuestSession(apiUrl, `/e/${eventSlug}/home`)}
              className="text-muted underline hover:no-underline"
            >
              {t('publicApp.mySchedule.guestEndSession')}
            </button>
          </div>
        </div>
      )}

      {/* Day filter */}
      {days.length > 1 && (
        <div
          role="group"
          aria-label={t('publicApp.mySchedule.filterByDay')}
          className="flex gap-2 mb-4 overflow-x-auto pb-1"
        >
          <button
            onClick={() => setTappedDay('all')}
            aria-pressed={dayFilter === 'all'}
            className={[
              'flex-shrink-0 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors',
              dayFilter === 'all'
                ? 'text-white border-transparent'
                : 'text-foreground-secondary border-border',
            ].join(' ')}
            style={dayFilter === 'all' ? { backgroundColor: 'var(--color-accent)' } : {}}
          >
            {t('publicApp.mySchedule.allDays')}
          </button>
          {days.map((day) => (
            <button
              key={day}
              onClick={() => setTappedDay(day)}
              aria-pressed={dayFilter === day}
              className={[
                'flex-shrink-0 px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors',
                dayFilter === day
                  ? 'text-white border-transparent'
                  : 'text-foreground-secondary border-border',
              ].join(' ')}
              style={dayFilter === day ? { backgroundColor: 'var(--color-accent)' } : {}}
            >
              {dayChipLabel(day, locale)}
            </button>
          ))}
        </div>
      )}

      {/* Empty state */}
      {isEmpty && (
        <div className="text-center py-12">
          <p className="text-4xl mb-3">📅</p>
          <p className="text-muted text-sm">
            {/* Never one day's: a day with nothing on it has no chip (`shownDay`). */}
            {t('publicApp.mySchedule.emptyAll')}
          </p>
        </div>
      )}

      {showAll && <WholePoolsNotice state={pools.state} onRetry={pools.retry} />}

      {/* Schedule items grouped by day */}
      {Array.from(byDay.entries()).map(([day, items]) => (
        <section key={day} className="mb-6">
          {day !== 'unscheduled' && (
            <h2 className="text-xs font-semibold uppercase tracking-wider text-muted mb-3">
              {dayHeading(day, locale)}
            </h2>
          )}
          <div className="flex flex-col gap-2">
            <Finished items={items.filter((item) => finished.has(item))} cardOf={cardOf} />
            {items.filter((item) => !finished.has(item)).map(cardOf)}
          </div>
        </section>
      ))}
    </main>
  );
}

/** What is over, folded above what is to come: at 15:00 the morning is not what they look for. */
function Finished({
  items,
  cardOf,
}: {
  items: ScheduleItem[];
  cardOf: (item: ScheduleItem) => ReactNode;
}) {
  const { t } = useI18n();
  if (items.length === 0) return null;
  return (
    <details>
      <summary className="cursor-pointer rounded-lg px-1 py-2 text-xs font-semibold text-muted hover:text-foreground">
        {t('publicApp.mySchedule.finished', { count: items.length })}
      </summary>
      <div className="mt-2 flex flex-col gap-2">{items.map(cardOf)}</div>
    </details>
  );
}

/**
 * "LIVE" or "Next" on a card. A halted bout is still on the piste (`isLiveStatus`), as the hub says;
 * a bout says so by its status alone, whatever the clock.
 */
function NowBadge({ item, live, next }: { item: ScheduleItem; live: boolean; next: boolean }) {
  const { t } = useI18n();
  const status = item.kind === 'match' || item.kind === 'poolBout' ? item.data.status : null;
  if (status === 'paused') {
    return (
      <span className="flex-shrink-0 rounded-full border border-border bg-background px-2 py-0.5 text-xs font-bold text-muted">
        {t('publicApp.live.paused')}
      </span>
    );
  }
  if (live || isLiveStatus(status ?? '')) {
    return (
      <span className="flex items-center gap-1 text-xs font-bold text-danger flex-shrink-0">
        <span className="w-1.5 h-1.5 rounded-full bg-danger motion-safe:animate-pulse" />
        {t('publicApp.mySchedule.live')}
      </span>
    );
  }
  if (!next) return null;
  return (
    <span className="flex-shrink-0 rounded-full bg-accent px-2 py-0.5 text-xs font-bold text-accent-foreground">
      {t('publicApp.me.schedule.next')}
    </span>
  );
}

/**
 * A card of the schedule. A bout's card is a link to the bout's page, where its
 * score and its hits are. A duty and a Workshop have no page to open from here:
 * a duty over a whole Pool names no bout.
 */
function ScheduleCard({
  href,
  className,
  children,
}: {
  href?: string;
  className: string;
  children: ReactNode;
}) {
  if (!href) return <div className={className}>{children}</div>;
  return (
    <Link href={href} className={`${className} block transition-colors hover:border-muted`}>
      {children}
    </Link>
  );
}

/** A bout's card opens the bout's page. */
function cardHref(item: ScheduleItem, eventSlug: string): string | undefined {
  const back = `/e/${eventSlug}/my-schedule`;
  if (item.kind === 'match') return boutPageHref(eventSlug, item.data.id, back);
  if (item.kind === 'poolBout') return boutPageHref(eventSlug, item.data.matchId, back);
  return undefined;
}

function cardTone(item: ScheduleItem, hasConflict: boolean): string {
  if (hasConflict) return 'border-danger/40 bg-danger/10';
  switch (item.kind) {
    case 'match':
      return 'border-border bg-surface';
    case 'poolBout':
      return 'border-border bg-background';
    case 'referee':
      return 'border-info/30 bg-info/10';
    case 'workshop':
      return 'border-warning/30 bg-warning/10';
  }
}

/** The first line of a card. `markOwn`: among all the bouts of their Pools, theirs say so. */
function WhenAndWhere({
  item,
  time,
  markOwn,
}: {
  item: ScheduleItem;
  time: string;
  markOwn: boolean;
}) {
  const { t } = useI18n();
  return (
    <p className="text-xs text-foreground-secondary mb-0.5">
      {time}
      {(item.kind === 'match' || item.kind === 'poolBout') && item.data.liceName && (
        <span className="ml-1">· {item.data.liceName}</span>
      )}
      {markOwn && item.kind === 'match' && (
        <span className="ml-2 rounded-full border border-border bg-surface px-2 py-0.5 font-bold text-foreground">
          {t('publicApp.mySchedule.yourMatch')}
        </span>
      )}
      {item.kind === 'referee' && item.data.poolName && (
        <span className="ml-1">· {item.data.poolName}</span>
      )}
    </p>
  );
}

/** One of the person's own bouts: its code, who they face, and the result once there is one. */
function OwnBoutLines({ match }: { match: ScheduleMatch }) {
  const { t } = useI18n();
  return (
    <>
      <p className="font-semibold text-foreground">{match.roundCode}</p>
      <p className="text-foreground-secondary text-xs mt-0.5">
        {t('publicApp.mySchedule.vs')} {match.opponentName ?? t('publicApp.mySchedule.tbd')}
        {match.tournamentName && ` · ${match.tournamentName}`}
        {match.teamName && ` · ${match.teamName}`}
      </p>
      {match.status === 'completed' && (
        <ScoreLine board={boardOf(match)} winner={winnerSide(match)} colors={match.sideColors}>
          <ResultPill outcome={match.outcome} />
        </ScoreLine>
      )}
    </>
  );
}

function DutyLines({ slot }: { slot: RefereeSlot }) {
  const { t } = useI18n();
  return (
    <>
      <p className="font-semibold text-info">
        {t('publicApp.mySchedule.refereePrefix')} — {dutyName(slot)}
      </p>
      <p className="text-info text-xs mt-0.5">
        {refereeRoleLabel(slot.skillName, t)}
        {slot.tournamentName && ` · ${slot.tournamentName}`}
      </p>
    </>
  );
}

/** A Workshop of the schedule: its name, whether she teaches or attends it, its waitlist mark
 *  (ruling 235), its place. */
function WorkshopLines({ workshop }: { workshop: ScheduleWorkshop }) {
  const { t } = useI18n();
  if (workshop.sessionCancelled) {
    // Struck through and marked, never dropped (ruling 529).
    return (
      <p className="flex items-center gap-2">
        <span className={`font-semibold ${CANCELLED_TEXT}`}>{workshop.workshopName}</span>
        <CancelledBadge t={t} />
      </p>
    );
  }
  return (
    <>
      <p className="flex items-center gap-2">
        <span className="font-semibold text-warning">{workshop.workshopName}</span>
        <WorkshopRoleChip role={workshop.role} />
      </p>
      {workshop.waitlisted && (
        <p className="text-warning text-xs mt-0.5">{t('publicApp.me.workshops.onWaitlist')}</p>
      )}
      {workshop.location && <p className="text-warning text-xs mt-0.5">📍 {workshop.location}</p>}
    </>
  );
}
