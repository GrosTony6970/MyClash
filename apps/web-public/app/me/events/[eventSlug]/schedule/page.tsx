'use client';

import { useParams } from 'next/navigation';
import { blockName } from '@myclash/types/programme-names';
import { useI18n } from '@myclash/next-i18n/client';
import { addDays, zonedToUtcIso } from '@myclash/time';
import type { ProgrammeBlock } from '@myclash/types';
import { Skeleton } from '@myclash/ui';
import {
  EventHubChrome,
  HubLoading,
  HubNotFound,
  HubReadFailed,
} from '@/components/me/EventHubChrome';
import { NoScheduleHere } from '@/components/me/NoScheduleHere';
import { ReadFailed } from '@/components/me/ReadFailed';
import { ScheduleView } from '@/components/me/ScheduleView';
import { SessionEnded } from '@/components/me/SessionEnded';
import { phaseEndKey } from '@/components/me/schedule-model';
import { useMyEvents, useProgramme } from '@/components/me/hooks';
import { useMySchedule } from '@/components/me/use-my-schedule';
import { useUnknownCaller } from '@/components/me/use-unknown-caller';
import type { ProgrammeContextRow } from '@/components/me/types';

const DEFAULT_TZ = 'Europe/Paris';
// Only non-commitment blocks become schedule context; competition/workshop
// windows are already represented by the user's own bouts + workshops.
const CONTEXT_BLOCK_TYPES = new Set<ProgrammeBlock['blockType']>(['break', 'admin']);

/** Scheduled end (epoch ms) of every competition phase block, keyed by `phaseEndKey`
 *  (Tournament, phase, and a Pools bar's round). A fight group's header ends no earlier
 *  than its block (e.g. 11:30, rounded up by the generator), and later when a bout
 *  runs past it. Same wall-clock→UTC path as `toContextRows`. */
function phaseWindowsFrom(
  blocks: ProgrammeBlock[],
  startDate: string | null,
  tz: string,
): Map<string, number> {
  const map = new Map<string, number>();
  if (!startDate) return map;
  const base = startDate.slice(0, 10);
  for (const block of blocks) {
    if (block.blockType !== 'competition' || !block.competitionId || !block.competitionPhase) {
      continue;
    }
    const day = addDays(base, block.dayIndex);
    const endIso = zonedToUtcIso(day, block.endTime, tz);
    if (!endIso) continue;
    const endMs = new Date(endIso).getTime();
    if (Number.isNaN(endMs)) continue;
    const key = phaseEndKey(block.competitionId, block.competitionPhase, block.competitionRound);
    const prev = map.get(key);
    // Keep the latest end if a phase is split across multiple blocks.
    if (prev == null || endMs > prev) map.set(key, endMs);
  }
  return map;
}

/** A programme block stores wall-clock (dayIndex off the event start + HH:MM);
 *  resolve each to a UTC instant so ScheduleView groups it by the right day. */
function toContextRows(
  blocks: ProgrammeBlock[],
  startDate: string | null,
  tz: string,
  t: (key: string, values?: Record<string, string | number>) => string,
): ProgrammeContextRow[] {
  if (!startDate) return [];
  const base = startDate.slice(0, 10);
  return blocks
    .filter((block) => CONTEXT_BLOCK_TYPES.has(block.blockType))
    .flatMap((block) => {
      const day = addDays(base, block.dayIndex);
      const start = zonedToUtcIso(day, block.startTime, tz);
      if (!start) return [];
      return [
        {
          id: block.id,
          // Named in the Fighter's language (S4, ruling 85): the API may send no label.
          label: blockName(block, block.competitionName, t),
          start,
          end: zonedToUtcIso(day, block.endTime, tz),
          blockType: block.blockType,
          colorHex: block.colorHex,
        },
      ];
    });
}

/** Per-event hub — Schedule tab (the in-venue "where am I due next"). */
export default function HubSchedulePage() {
  const { eventSlug } = useParams<{ eventSlug: string }>();
  const { events, loading, error, signedOut, retry } = useMyEvents(eventSlug);
  const myEvent = events?.find((e) => e.event.slug === eventSlug) ?? null;

  if (loading) return <HubLoading />;
  if (error) return <HubReadFailed onRetry={retry} signedOut={signedOut} />;
  if (!myEvent) return <HubNotFound />;

  return (
    <EventHubChrome myEvent={myEvent} active="schedule">
      <ScheduleTab
        eventId={myEvent.event.id}
        timezone={myEvent.event.timezone}
        startDate={myEvent.event.startDate}
        slug={myEvent.event.slug}
      />
    </EventHubChrome>
  );
}

function ScheduleTab({
  eventId,
  timezone,
  startDate,
  slug,
}: {
  eventId: string;
  timezone: string | null;
  startDate: string | null;
  slug: string;
}) {
  const { t } = useI18n();
  const { schedule, state, loading, updatedAt, offline, retry } = useMySchedule(eventId);
  const { blocks } = useProgramme(eventId);
  const signedOut = state === 'signedOut';
  const unknown = useUnknownCaller(signedOut);
  if (unknown === 'account') return <NoScheduleHere />;
  if (unknown === 'visitor') return <SessionEnded />;
  if (loading || (signedOut && !unknown)) return <Skeleton className="h-40 w-full rounded-xl" />;
  // The Event went hidden from her after the hub listed it (ruling 164): no Retry fixes that.
  if (state === 'notFound') return <HubNotFound />;
  // No schedule and no copy on the phone: say so and offer the retry. It was a skeleton for ever.
  if (!schedule) {
    return <ReadFailed title={t('publicApp.mySchedule.loadFailedTitle')} onRetry={retry} />;
  }
  const tz = timezone ?? DEFAULT_TZ;
  const programme = toContextRows(blocks, startDate, tz, t);
  const phaseEndByKey = phaseWindowsFrom(blocks, startDate, tz);
  return (
    <ScheduleView
      schedule={schedule}
      timezone={timezone}
      eventSlug={slug}
      programme={programme}
      phaseEndByKey={phaseEndByKey}
      updatedAt={updatedAt}
      offline={offline}
    />
  );
}
