/**
 * The Events this phone holds something for, with no network: a stored pass, a kept schedule. For the
 * "No network" page, which leads to each.
 */
import { heldScheduleKeys } from '../components/me/schedule-copy';
import { heldPassSlugs } from './event-pass';

export interface HeldEvent {
  slug: string;
  pass: boolean;
  /** The page that shows the schedule this phone holds; null when it holds none. */
  scheduleHref: string | null;
}

/** A signed-in person's schedule is kept under the Event's id, which is no address: never shown. */
const AN_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export function heldEvents(): HeldEvent[] {
  const passes = new Set(heldPassSlugs());
  const schedules = new Set(heldScheduleKeys().filter((key) => !AN_ID.test(key)));
  return [...new Set([...passes, ...schedules])].sort().map((slug) => ({
    slug,
    pass: passes.has(slug),
    scheduleHref: schedules.has(slug) ? `/e/${slug}/my-schedule` : null,
  }));
}

/** What the page somebody asked for with no network is about. */
export interface AskedPage {
  /** The live board, a bout or a piste: "the live scores need the network". */
  live: boolean;
  eventSlug: string | null;
  /** Her schedule at that Event, on the side of the app she asked from. */
  scheduleHref: string | null;
}

export function askedPage(path: string): AskedPage {
  const [, area, slug, page] = /^\/(e|me\/events)\/([^/]+)(?:\/([^/]+))?/.exec(path) ?? [];
  if (!area || !slug) return { live: false, eventSlug: null, scheduleHref: null };
  return {
    live: area === 'e' && ['live', 'match', 'lice'].includes(page ?? ''),
    eventSlug: slug,
    scheduleHref: area === 'e' ? `/e/${slug}/my-schedule` : `/me/events/${slug}/schedule`,
  };
}
