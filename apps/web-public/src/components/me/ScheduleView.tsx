'use client';

import { formatInZone } from '@myclash/time';
import { blockTint, resolveBlockAccent } from '@myclash/types';
import { CollapsibleSection, EmptyState, statusLabel, useClock } from '@myclash/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { getPublicApiUrl } from '../../lib/api-url';
import { ClashCheckNotice } from './ClashCheckNotice';
import { CommitmentCard } from './CommitmentCard';
import {
  detectConflicts,
  fightItems,
  fightWindow,
  spreadBlockConflicts,
  uncheckedCount,
  workshopTimed,
  type TimedItem,
} from './conflicts';
import { kindAccentClass } from './kind-accent';
import { matchKindHash, matchKindLabel } from './match-kind';
import { ownBoardOf } from './own-board';
import { refereeRoleLabel } from './referee-role';
import { ScheduleUpdatedBadge } from './ScheduleUpdatedBadge';
import { boutPageHref } from '@/lib/bout-page';
import { poolNameWithTier } from '@/lib/pool-tier-name';
import {
  aggregateReferee,
  fightGroup,
  fightHeaderEnd,
  partitionAtBars,
  phaseEndKey,
  scheduleWorkshops,
  type RefereeAggregate,
  type ScheduleWorkshop,
} from './schedule-model';
import { classifyTime, type TemporalState } from './schedule-time';
import type { PersonSchedule, ProgrammeContextRow, ScheduleMatch } from './types';
import { WorkshopRoleChip } from './WorkshopRoleChip';

const DEFAULT_TZ = 'Europe/Paris';

type DisplayItem =
  | { kind: 'fight'; key: string; time: string | null; data: ScheduleMatch }
  | { kind: 'referee'; key: string; time: string | null; data: RefereeAggregate }
  | { kind: 'workshop'; key: string; time: string | null; data: ScheduleWorkshop };

/** A sub-group of same-tournament fights / same-tournament referee assignments /
 *  workshops taught or attended, rendered under one collapsible title + a connecting thread. */
interface Group {
  key: string;
  kind: 'fight' | 'referee' | 'workshop';
  title: string;
  /** Header tokens: pool / lice shown only when uniform across the group; the
   *  timeslot spans the group's earliest start → latest end. */
  poolName?: string | null;
  liceName?: string | null;
  startMs: number | null;
  endMs: number | null;
  items: DisplayItem[];
  firstTime: number;
}

function localeTag(locale: string): string {
  return locale === 'fr' ? 'fr-FR' : 'en-GB';
}

export function ScheduleView({
  schedule,
  timezone,
  eventSlug,
  /** Non-commitment programme blocks (lunch, ceremonies…) shown as context. */
  programme,
  /** Scheduled competition-block ends (epoch ms) keyed
   *  `${tournamentId}:${phase}`. A fight group's header ends no earlier than
   *  its block's end — see `fightHeaderEnd`. */
  phaseEndByKey,
  /** When set, render the "Updated HH:MM (· offline)" stale badge. */
  updatedAt,
  offline = false,
}: {
  schedule: PersonSchedule;
  timezone: string | null;
  eventSlug?: string;
  programme?: ProgrammeContextRow[];
  phaseEndByKey?: Map<string, number>;
  updatedAt?: number | null;
  offline?: boolean;
}): ReactNode {
  const { t, locale } = useI18n();
  const tz = timezone ?? DEFAULT_TZ;
  const tag = localeTag(locale);

  // Live "now" clock so LIVE / NEXT track the current time and advance as the
  // event unfolds. `useClock` also honours an active super-admin time simulation
  // (the `time_simulation` feature flag) and reports it, so fights can fall back
  // to their scheduled slot while the clock is simulated. ScheduleView only ever
  // mounts on the client, so it never hydrates on the server.
  const { nowMs: now, simulated } = useClock(getPublicApiUrl());

  // Retractable day + weapon sections. Default expanded (a key present in the set
  // is collapsed); state is in-memory for the tab's lifetime.
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const toggle = (key: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const isOpen = (key: string) => !collapsed.has(key);

  const fmtTime = (iso: string | null) =>
    iso
      ? formatInZone(iso, tz, { hour: '2-digit', minute: '2-digit' }, tag)
      : t('publicApp.me.schedule.tbd');
  const fmtDay = (iso: string) =>
    formatInZone(iso, tz, { weekday: 'long', day: 'numeric', month: 'long' }, tag);
  /** "09:00–11:12" (or a single time when start == end / no end) from epoch ms. */
  const fmtSlot = (startMs: number | null, endMs: number | null): string | null => {
    if (startMs == null) return null;
    const a = fmtTime(new Date(startMs).toISOString());
    const b = endMs != null ? fmtTime(new Date(endMs).toISOString()) : null;
    return b && b !== a ? `${a}–${b}` : a;
  };

  // Fold the many per-match referee slots into one card per pool / bracket tier.
  const referees = aggregateReferee(schedule.refereeSlots);
  // The sessions taught, then the ones booked; one taught and booked shows once, as taught.
  const workshops = scheduleWorkshops(schedule);

  // Her Pool, with its level in a round with levels (S2 part 3).
  const poolOf = (m: ScheduleMatch): string | null =>
    m.poolName ? poolNameWithTier(m.poolName, m.poolTier, t) : null;

  const refereePhaseLabel = (r: RefereeAggregate): string | null => {
    const kind = matchKindLabel(t, r.matchKind, r.roundOfCount, r.swissRound);
    // Pool phase: `poolName` already reads "Pool N", so drop the redundant "Pool"
    // kind; bracket phases keep their distinct kind label ("Final", "Round of 16").
    return r.matchKind === 'pool' ? (r.poolName ?? kind) : (kind ?? r.poolName);
  };
  const refereeTitle = (r: RefereeAggregate): string => {
    const phase = refereePhaseLabel(r);
    const ref = t('publicApp.me.schedule.referee');
    return phase ? `${ref} · ${phase}` : ref;
  };

  // Conflict detection spans matches and their blocks (Pool, bracket, Swiss) + referee
  // windows + workshops (bidirectional). A bout is named by its block, never the
  // opponent. Only items with a known end take part: a bout's planned length and a
  // duty's end come from the API, and nothing here invents one.
  const boutKey = (m: ScheduleMatch) => `fight-${m.id}`;
  const timed: TimedItem[] = [
    ...fightItems(schedule, boutKey, t),
    ...referees.flatMap((r) =>
      r.startMs != null && r.endMs != null
        ? [{ key: r.key, label: refereeTitle(r), startMs: r.startMs, endMs: r.endMs }]
        : [],
    ),
    ...workshops.flatMap((w) => {
      const ti = workshopTimed(w.key, w.workshopName, w);
      return ti ? [ti] : [];
    }),
  ];
  const conflicts = spreadBlockConflicts(detectConflicts(timed), schedule, boutKey);

  const items: DisplayItem[] = [
    ...schedule.matches.map((m): DisplayItem => ({
      kind: 'fight',
      key: boutKey(m),
      time: m.scheduledAt,
      data: m,
    })),
    ...referees.map((r): DisplayItem => ({
      kind: 'referee',
      key: r.key,
      time: r.startIso,
      data: r,
    })),
    ...workshops.map((w): DisplayItem => ({
      kind: 'workshop',
      key: w.key,
      time: w.sessionStart,
      data: w,
    })),
  ].sort(
    (a, b) =>
      (a.time ? new Date(a.time).getTime() : Infinity) -
      (b.time ? new Date(b.time).getTime() : Infinity),
  );

  // Classify each commitment against the real clock (LIVE = in progress now;
  // NEXT = first still-upcoming). Referee aggregates classify by their [start,end]
  // window, like workshops.
  const states = new Map<string, TemporalState>(
    items.map((i) => [
      i.key,
      classifyTime(
        {
          kind: i.kind,
          startMs: i.time ? new Date(i.time).getTime() : null,
          endMs:
            i.kind === 'workshop'
              ? i.data.sessionEnd
                ? new Date(i.data.sessionEnd).getTime()
                : null
              : i.kind === 'referee'
                ? i.data.endMs
                : (fightWindow(i.data)?.endMs ?? null),
          status: i.kind === 'fight' ? i.data.status : undefined,
          cancelled: i.kind === 'workshop' && i.data.sessionCancelled === true,
        },
        now,
        simulated,
      ),
    ]),
  );
  const liveKeys = new Set([...states].filter(([, s]) => s === 'live').map(([key]) => key));
  const nextKey = items.find((i) => states.get(i.key) === 'upcoming')?.key;

  // On open, jump to whatever is happening now (LIVE), else the next upcoming
  // commitment. Runs once — later clock ticks must not yank the scroll.
  const scrollTargetKey = items.find((i) => liveKeys.has(i.key))?.key ?? nextKey ?? null;
  const didScrollRef = useRef(false);
  useEffect(() => {
    if (didScrollRef.current || !scrollTargetKey) return;
    const el = document.getElementById(scrollTargetKey);
    if (el) {
      el.scrollIntoView({ block: 'center', behavior: 'auto' });
      didScrollRef.current = true;
    }
  }, [scrollTargetKey]);

  if (items.length === 0) {
    return <EmptyState title={t('publicApp.me.schedule.emptyAll')} />;
  }

  // Group commitments by calendar day (event-local); programme bars keyed by the
  // same day format so they render under the day they fall on.
  const byDay = new Map<string, DisplayItem[]>();
  for (const item of items) {
    const day = item.time
      ? formatInZone(item.time, tz, { year: 'numeric', month: '2-digit', day: '2-digit' }, tag)
      : 'unscheduled';
    byDay.set(day, [...(byDay.get(day) ?? []), item]);
  }
  const programmeByDay = new Map<string, ProgrammeContextRow[]>();
  for (const row of programme ?? []) {
    const day = formatInZone(
      row.start,
      tz,
      { year: 'numeric', month: '2-digit', day: '2-digit' },
      tag,
    );
    programmeByDay.set(day, [...(programmeByDay.get(day) ?? []), row]);
  }

  function groupKeyOf(item: DisplayItem): string {
    if (item.kind === 'fight') return fightGroup(item.data, t).key;
    if (item.kind === 'referee') return `r:${item.data.tournamentName ?? ''}`;
    return 'w';
  }

  function groupTitle(item: DisplayItem): string {
    if (item.kind === 'fight') return fightGroup(item.data, t).title;
    if (item.kind === 'referee')
      return t('publicApp.me.schedule.refereeingGroup', {
        tournament: item.data.tournamentName ?? '',
      });
    return t('publicApp.me.hub.tabWorkshops');
  }

  /** Pool / lice / [start,end] window of one commitment, for header tokens. */
  function itemBounds(item: DisplayItem): {
    pool: string | null;
    lice: string | null;
    start: number | null;
    end: number | null;
  } {
    if (item.kind === 'fight') {
      const start = item.data.scheduledAt ? new Date(item.data.scheduledAt).getTime() : null;
      const blockEnd =
        item.data.tournamentId && item.data.phase
          ? (phaseEndByKey?.get(
              phaseEndKey(item.data.tournamentId, item.data.phase, item.data.poolRound),
            ) ?? null)
          : null;
      return {
        pool: poolOf(item.data),
        lice: item.data.liceName,
        start,
        end: fightHeaderEnd(item.data, blockEnd),
      };
    }
    if (item.kind === 'referee') {
      return {
        pool: item.data.poolName,
        lice: item.data.liceName,
        start: item.data.startMs,
        end: item.data.endMs ?? item.data.startMs,
      };
    }
    const start = item.data.sessionStart ? new Date(item.data.sessionStart).getTime() : null;
    const end = item.data.sessionEnd ? new Date(item.data.sessionEnd).getTime() : start;
    return { pool: null, lice: null, start, end };
  }

  function groupsFor(segItems: DisplayItem[]): Group[] {
    const map = new Map<string, Group>();
    for (const item of segItems) {
      const key = groupKeyOf(item);
      let g = map.get(key);
      if (!g) {
        g = {
          key,
          kind: item.kind,
          title: groupTitle(item),
          poolName: null,
          liceName: null,
          startMs: null,
          endMs: null,
          items: [],
          firstTime: item.time ? new Date(item.time).getTime() : Infinity,
        };
        map.set(key, g);
      }
      g.items.push(item);
    }
    // Derive header tokens: pool / lice only when uniform across the group; the
    // timeslot spans the earliest start → latest end.
    for (const g of map.values()) {
      const bounds = g.items.map(itemBounds);
      const pools = [...new Set(bounds.map((b) => b.pool).filter((x): x is string => !!x))];
      const lices = [...new Set(bounds.map((b) => b.lice).filter((x): x is string => !!x))];
      const starts = bounds.map((b) => b.start).filter((n): n is number => n != null);
      const ends = bounds.map((b) => b.end).filter((n): n is number => n != null);
      g.poolName = pools.length === 1 ? pools[0]! : null;
      g.liceName = lices.length === 1 ? lices[0]! : null;
      g.startMs = starts.length ? Math.min(...starts) : null;
      g.endMs = ends.length ? Math.max(...ends) : null;
    }
    return [...map.values()].sort((a, b) => a.firstTime - b.firstTime);
  }

  // A day is a chronological sequence of programme bars (hard dividers) and
  // segments (break-free spans of commitments grouped by weapon). A weapon that
  // straddles a break therefore appears as a section on either side of the bar.
  type DayRow =
    { type: 'bar'; bar: ProgrammeContextRow } | { type: 'segment'; index: number; groups: Group[] };

  function rowsForDay(day: string, dayItems: DisplayItem[]): DayRow[] {
    const slices = partitionAtBars(
      dayItems.map((item) => ({
        item,
        sort: item.time ? new Date(item.time).getTime() : Infinity,
      })),
      (programmeByDay.get(day) ?? []).map((bar) => ({ bar, sort: new Date(bar.start).getTime() })),
    );
    return slices.map((slice): DayRow =>
      slice.type === 'bar'
        ? { type: 'bar', bar: slice.bar }
        : { type: 'segment', index: slice.index, groups: groupsFor(slice.items) },
    );
  }

  function statusFor(m: ScheduleMatch) {
    if (m.status === 'running')
      return { label: t('publicApp.me.schedule.live'), tone: 'live' as const };
    if (m.status === 'paused')
      return { label: statusLabel('match', 'paused', t), tone: 'live' as const };
    if (m.status === 'voided')
      return { label: statusLabel('match', 'voided', t), tone: 'lost' as const };
    if (m.status === 'completed') {
      // A duel bout's duels won, any other bout's scores (`boardOf`), her side first.
      const { mine: my, theirs: opp } = ownBoardOf(m);
      // `a` is the VIEWER's score and `b` the opponent's, whichever side they
      // were on — the old `{red}`/`{blue}` names claimed a side these never had.
      const vals = { a: String(my), b: String(opp) };
      // The result is the server's, decided from the recorded winner. Comparing
      // the numbers called a forfeit won on the lower score a loss. A copy cached
      // before the API sent `outcome` claims no result.
      if (m.outcome === 'win')
        return { label: t('publicApp.me.schedule.won', vals), tone: 'done' as const };
      if (m.outcome === 'loss')
        return { label: t('publicApp.me.schedule.lost', vals), tone: 'lost' as const };
      if (m.outcome === 'draw')
        return { label: t('publicApp.me.schedule.draw', vals), tone: 'draw' as const };
      return undefined;
    }
    return { label: t('publicApp.me.schedule.upcoming'), tone: 'pending' as const };
  }

  function renderCard(item: DisplayItem): ReactNode {
    const conflict = conflicts.get(item.key);
    const conflictLabel = conflict?.length
      ? t('publicApp.me.schedule.conflictsWith', { items: conflict.join(', ') })
      : null;
    if (item.kind === 'fight') {
      const m = item.data;
      return (
        <CommitmentCard
          kind="fight"
          timeLabel={fmtTime(m.scheduledAt)}
          place={m.liceName}
          title={`${t('publicApp.me.schedule.vs')} ${m.opponentName ?? t('publicApp.me.schedule.tbd')}`}
          // Her team last, for a bout she fights as a member of one: where every surface puts it.
          meta={[poolOf(m), m.teamName].filter(Boolean).join(' · ') || null}
          status={statusFor(m)}
          conflict={conflictLabel}
          isNext={item.key === nextKey}
          nextLabel={t('publicApp.me.schedule.next')}
          isLive={liveKeys.has(item.key)}
          liveLabel={t('publicApp.me.schedule.live')}
          side={m.isRed ? 'red' : 'blue'}
          sideColors={m.sideColors}
          href={
            eventSlug
              ? boutPageHref(eventSlug, m.id, `/me/events/${eventSlug}/schedule`)
              : undefined
          }
        />
      );
    }
    if (item.kind === 'referee') {
      const r = item.data;
      return (
        <CommitmentCard
          kind="referee"
          timeLabel={fmtTime(r.startIso)}
          place={r.liceName}
          title={refereeTitle(r)}
          meta={t(
            r.count === 1
              ? 'publicApp.me.schedule.matchCountOne'
              : 'publicApp.me.schedule.matchCount',
            { count: r.count },
          )}
          refLabel={refereeRoleLabel(r.skillName, t)}
          refColor={r.skillColor ?? 'slate'}
          conflict={conflictLabel}
          isNext={item.key === nextKey}
          nextLabel={t('publicApp.me.schedule.next')}
          isLive={liveKeys.has(item.key)}
          liveLabel={t('publicApp.me.schedule.live')}
          href={
            eventSlug && r.tournamentSlug
              ? `/me/events/${eventSlug}/t/${r.tournamentSlug}${matchKindHash(r.matchKind)}`
              : undefined
          }
        />
      );
    }
    const w = item.data;
    // "until 18:00 · with Jean Dupont": the session's own end, and who teaches what she attends.
    const meta = [
      w.sessionEnd ? t('publicApp.me.schedule.until', { time: fmtTime(w.sessionEnd) }) : null,
      w.instructorNames.length > 0
        ? t('publicApp.me.schedule.withInstructors', {
            names: new Intl.ListFormat(tag, { type: 'conjunction' }).format(w.instructorNames),
          })
        : null,
    ].filter(Boolean);
    return (
      <CommitmentCard
        kind="workshop"
        timeLabel={fmtTime(w.sessionStart)}
        place={w.location}
        title={w.workshopName}
        meta={meta.length > 0 ? meta.join(' · ') : null}
        struck={w.sessionCancelled}
        roleChip={<WorkshopRoleChip role={w.role} />}
        status={
          w.sessionCancelled
            ? { label: statusLabel('workshopSession', 'cancelled', t), tone: 'lost' }
            : w.waitlisted
              ? { label: t('publicApp.me.workshops.onWaitlist'), tone: 'pending' }
              : undefined
        }
        conflict={conflictLabel}
        isNext={item.key === nextKey}
        nextLabel={t('publicApp.me.schedule.next')}
        isLive={liveKeys.has(item.key)}
        liveLabel={t('publicApp.me.schedule.live')}
        href={
          // A session she teaches opens her instructor page, as the event overview's row does.
          w.role === 'teaching'
            ? eventSlug
              ? '/me/instructor'
              : undefined
            : eventSlug && w.workshopSlug
              ? `/me/events/${eventSlug}/workshops#workshop-${w.workshopSlug}`
              : undefined
        }
      />
    );
  }

  function renderBar(row: ProgrammeContextRow): ReactNode {
    // A bar with no admin-chosen colour still has one: its kind's default,
    // resolved from the same table the organiser's picker rings.
    const tint = blockTint(resolveBlockAccent(row.blockType, row.colorHex));
    return (
      <div
        style={{ borderColor: tint.borderColor, backgroundColor: tint.backgroundColor }}
        className="flex items-center gap-3 rounded-lg border border-l-4 px-4 py-3 text-sm text-foreground"
      >
        {/* The page ink, not the bar's colour: amber on its own wash was 1.87:1 (D30). */}
        <span className="shrink-0 font-bold tabular-nums text-foreground-secondary">
          {fmtTime(row.start)}
          {row.end ? `–${fmtTime(row.end)}` : ''}
        </span>
        <span className="truncate font-semibold">{row.label}</span>
      </div>
    );
  }

  function renderDayBody(day: string, dayItems: DisplayItem[]): ReactNode {
    return rowsForDay(day, dayItems).map((row) => {
      if (row.type === 'bar') {
        return <div key={`bar-${row.bar.id}`}>{renderBar(row.bar)}</div>;
      }
      return (
        <div key={`seg-${row.index}`} className="flex flex-col gap-3">
          {row.groups.map((group) => {
            const secKey = `sec:${day}:${row.index}:${group.key}`;
            const slot = fmtSlot(group.startMs, group.endMs);
            const meta = [group.poolName, group.liceName, slot].filter(Boolean).join(' · ');
            return (
              <CollapsibleSection
                key={secKey}
                open={isOpen(secKey)}
                onToggle={() => toggle(secKey)}
                headerClassName="mb-1.5"
                bodyClassName="ml-1 flex flex-col gap-2 border-l-2 border-border pl-4"
                header={
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        className={[
                          'h-2 w-2 shrink-0 rounded-full',
                          kindAccentClass(group.kind),
                        ].join(' ')}
                      />
                      <span className="truncate text-base font-bold text-foreground">
                        {group.title}
                      </span>
                    </span>
                    {meta && (
                      <span className="truncate pl-4 text-sm font-medium text-muted">{meta}</span>
                    )}
                  </span>
                }
              >
                {group.items.map((item) => (
                  <div key={item.key} id={item.key}>
                    {renderCard(item)}
                  </div>
                ))}
              </CollapsibleSection>
            );
          })}
        </div>
      );
    });
  }

  return (
    <div>
      <ClashCheckNotice
        count={uncheckedCount(
          // A cancelled session will not run: nothing for the check to miss (ruling 529).
          items.map((i) => ({
            key: i.key,
            time: i.kind === 'workshop' && i.data.sessionCancelled ? null : i.time,
          })),
          timed,
        )}
      />
      {updatedAt != null && (
        <ScheduleUpdatedBadge updatedAt={updatedAt} offline={offline} tz={tz} />
      )}

      {[...byDay.entries()].map(([day, dayItems]) =>
        day === 'unscheduled' ? (
          <section key={day} className="mb-4">
            <div className="flex flex-col gap-3 pl-3 sm:pl-4">{renderDayBody(day, dayItems)}</div>
          </section>
        ) : (
          <section key={day} className="mb-4">
            <CollapsibleSection
              open={isOpen(`day:${day}`)}
              onToggle={() => toggle(`day:${day}`)}
              headerClassName="mb-2 mt-1"
              bodyClassName="flex flex-col gap-3 pl-3 sm:pl-4"
              header={
                <span className="truncate font-display text-xl font-bold text-foreground">
                  {fmtDay(dayItems.find((i) => i.time)?.time ?? day)}
                </span>
              }
            >
              {renderDayBody(day, dayItems)}
            </CollapsibleSection>
          </section>
        ),
      )}
    </div>
  );
}
