/**
 * The Events this phone holds something of, for the "No network" page. It offers a page only when that page
 * opens: its copy is kept, and what it shows is on the phone.
 */
import { keptMyEvents } from '../components/me/my-events-copy';
import { heldScheduleKeys } from '../components/me/schedule-copy';
import { heldPassSlugs } from './event-pass';
import { keptPaths } from './kept-pages';

export interface HeldEvent {
  slug: string;
  /** Known for a signed-in person's Events; else null, and the page shows the address. */
  name: string | null;
  passHref: string | null;
  scheduleHref: string | null;
  /** Her own page of the Event, in the personal space. */
  eventHref: string | null;
}

export async function heldEvents(): Promise<HeldEvent[]> {
  const pages = new Set(await keptPaths());
  const passes = new Set(heldPassSlugs());
  const schedules = new Set(heldScheduleKeys());
  const mine = new Map((keptMyEvents() ?? []).map(({ event }) => [event.slug, event]));
  const opens = (path: string, holds: boolean) => (holds && pages.has(path) ? path : null);

  const slugs = new Set([...passes, ...schedules, ...mine.keys()]);
  return [...slugs].sort().flatMap((slug) => {
    // Hers is kept under the Event's id, a guest's under its address.
    const hers = schedules.has(mine.get(slug)?.id ?? '');
    const event: HeldEvent = {
      slug,
      name: mine.get(slug)?.name ?? null,
      passHref: opens(`/e/${slug}/pass`, passes.has(slug)),
      scheduleHref:
        opens(`/me/events/${slug}/schedule`, hers) ??
        opens(`/e/${slug}/my-schedule`, schedules.has(slug)),
      eventHref: opens(`/me/events/${slug}`, hers),
    };
    return event.passHref || event.scheduleHref || event.eventHref ? [event] : [];
  });
}

/** What the page somebody asked for with no network is about. */
export interface AskedPage {
  /** The live board, a bout or a piste: "the live scores need the network". */
  live: boolean;
  eventSlug: string | null;
}

export function askedPage(path: string): AskedPage {
  const [, area, slug, page] = /^\/(e|me\/events)\/([^/]+)(?:\/([^/]+))?/.exec(path) ?? [];
  return {
    live: area === 'e' && ['live', 'match', 'lice'].includes(page ?? ''),
    eventSlug: slug ?? null,
  };
}
