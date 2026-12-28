/**
 * Workshop catalog — T-803
 * Route: /e/[eventSlug]/workshops
 *
 * AC:
 *   ✓ Fuzzy search (title or instructor) + category/level/language filters
 *   ✓ Anonymous can browse; enroll requires login
 */

import { BackLink } from '@/components/BackLink';
import { getServerApiUrl } from '@/lib/api-url';
import { titled } from '@/lib/page-metadata';
import { requestLoginHeader } from '@/lib/login-cookie';
import { everyReadCame, readFailed } from '@/lib/page-reads';
import { PartsNotLoaded } from '@/components/PartsNotLoaded';
import { WholePage } from '@/components/WholePage';
import { getServerT } from '@myclash/next-i18n/server';
import { WorkshopsBrowser, type WorkshopListItem } from './WorkshopsBrowser';
import { eventOrNotFound } from '../_lib/event-or-not-found';

interface Props {
  params: Promise<{ eventSlug: string }>;
}

export const generateMetadata = titled('publicApp.titles.workshops');

/** Null when the list could not be read: the page then says so, never "no Workshop matches". */
async function fetchWorkshops(
  eventSlug: string,
  apiUrl: string,
): Promise<WorkshopListItem[] | null> {
  try {
    const res = await fetch(`${apiUrl}/api/v1/events/${eventSlug}/public-workshops`, {
      cache: 'no-store',
      headers: await requestLoginHeader(),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as WorkshopListItem[];
  } catch {
    readFailed();
    return null;
  }
}

export default async function WorkshopsPage({ params }: Props) {
  const { eventSlug } = await params;
  const t = await getServerT();
  const apiUrl = getServerApiUrl();
  const [workshops, event] = await Promise.all([
    fetchWorkshops(eventSlug, apiUrl),
    eventOrNotFound(eventSlug),
  ]);

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6">
      {everyReadCame() && <WholePage />}
      <BackLink
        href={`/e/${eventSlug}/home`}
        label={t('publicApp.eventHome.backToHome')}
        className="mb-4"
      />
      <h1
        className="mb-4 font-display text-2xl font-bold sm:text-3xl"
        style={{ fontFamily: 'var(--font-display)', color: 'var(--color-accent)' }}
      >
        {t('publicApp.eventHome.section.workshops')}
      </h1>

      <PartsNotLoaded />
      {workshops && (
        <WorkshopsBrowser workshops={workshops} eventSlug={eventSlug} timezone={event.timezone} />
      )}
    </main>
  );
}
