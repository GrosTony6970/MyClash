'use client';

import { useParams, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useI18n } from '@myclash/next-i18n/client';
import { Skeleton } from '@myclash/ui';
import {
  EventHubChrome,
  HubLoading,
  HubNotFound,
  HubReadFailed,
} from '@/components/me/EventHubChrome';
import { useMyEvents } from '@/components/me/hooks';
import { hubTabPath } from '@/components/me/hub-tabs';
import { ReadFailed } from '@/components/me/ReadFailed';
import { RecapCards } from '@/components/me/recap/RecapCards';
import { useRecap } from '@/components/me/recap/use-recap';
import type { MyEventInfo } from '@/components/me/types';

/** The hub's Recap tab: her Event in five cards at most, which she can share. */
export default function HubRecapPage() {
  const { eventSlug } = useParams<{ eventSlug: string }>();
  const { events, loading, error, signedOut, retry } = useMyEvents(eventSlug);
  const myEvent = events?.find((e) => e.event.slug === eventSlug) ?? null;

  if (loading) return <HubLoading />;
  if (error) return <HubReadFailed onRetry={retry} signedOut={signedOut} />;
  if (!myEvent) return <HubNotFound />;

  return (
    <EventHubChrome myEvent={myEvent} active="recap">
      <Recap key={myEvent.event.id} event={myEvent.event} />
    </EventHubChrome>
  );
}

function Recap({ event }: { event: MyEventInfo }) {
  const { t } = useI18n();
  const router = useRouter();
  const { read, retry } = useRecap(event.id);
  const notReady = typeof read === 'object' && !read.ready;
  const overview = hubTabPath(event.slug, 'overview');

  // A recap can go away: she booked a Workshop that is still to come (ruling 1927).
  useEffect(() => {
    if (notReady) router.replace(overview);
  }, [notReady, overview, router]);

  if (read === 'failed') {
    return <ReadFailed title={t('publicApp.tournament.partFailed')} onRetry={retry} />;
  }
  if (read === 'loading' || !read.ready) {
    return <Skeleton className="mx-auto aspect-[4/5] w-full max-w-[28rem]" />;
  }
  return <RecapCards answer={read} />;
}
