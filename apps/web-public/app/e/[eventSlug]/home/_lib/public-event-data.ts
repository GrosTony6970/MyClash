/**
 * Shared types, fetchers and helpers for the public event pages (home, the two
 * schedule pages, the tournaments list). Extracted from PublicHome so the home,
 * the per-kind schedule pages and the tournaments full-list page all use one
 * implementation rather than duplicated markup/fetch logic. Server-only (uses
 * `fetch` with `cache: 'no-store'`).
 */

import { requestLoginHeader } from '@/lib/login-cookie';
import { readFailed } from '@/lib/page-reads';
import type { ListBoard } from '@myclash/types/screen-board';
import type { LiveState } from '../../live/use-live-board';

export interface Tournament {
  id: string;
  slug: string;
  name: string;
  status: string | null;
  color: string | null;
  ruleset_code: string | null;
  registered: number;
  waitlistCount: number;
  poolCount: number;
  bracketSize: number;
  refereeCount: number;
  poolFightsTotal: number;
  poolFightsCompleted: number;
  bracketFightsTotal: number;
  bracketFightsCompleted: number;
  /** Earliest / latest scheduled match (ISO) — earliest = the first pool. */
  scheduledStart: string | null;
  scheduledEnd: string | null;
}

/**
 * The placement fields (`venueId`/`areaId`) are what let the schedule grid put a
 * workshop in the right room column; the API has always sent them on this
 * payload — this type just used to drop them on the floor.
 */
export interface PublicWorkshopSession {
  id: string;
  startsAt: string | null;
  endsAt: string | null;
  venueId: string | null;
  areaId: string | null;
  capacity: number | null;
  confirmedCount: number;
  /** `cancelled`: struck through, never live (ruling 526). The API sends it; absent in an older
   *  payload, read as not cancelled. */
  status?: string | null;
}

export interface PublicWorkshop {
  id: string;
  slug: string;
  title: string;
  category: string | null;
  level: string | null;
  capacity: number | null;
  color: string | null;
  coverImageUrl: string | null;
  durationMinutes: number | null;
  instructors: Array<{ displayName: string }>;
  sessions: PublicWorkshopSession[];
}

/** A workshop-only break bar (lunch, pause…) — mirrors the API's WorkshopBreakView. */
export interface PublicWorkshopBreak {
  id: string;
  dayIndex: number;
  startTime: string;
  endTime: string;
  label: string | null;
  color: string | null;
}

export interface PublicVenue {
  id: string;
  name: string;
  address: string | null;
  hosts_tournament: boolean;
  hosts_workshop: boolean;
  /** `sort_order` is already on the wire; sorting on it keeps grid columns stable. */
  venue_areas: Array<{ id: string; name: string; sort_order?: number | null }> | null;
}

/** A bout of `live-state` the home features; its board fields (`ListBoard`, call 44). */
export interface HighlightMatch extends ListBoard {
  id: string;
  roundCode: string;
  status: string;
  scheduledAt: string | null;
  redFighterName: string | null;
  blueFighterName: string | null;
  redScore: number;
  blueScore: number;
  liceName: string | null;
  tournamentName: string | null;
}

interface ParticipantRow {
  personId: string;
  tournaments: Array<{ registrationState: 'active' | 'waitlist' }>;
}

/** What stands for a read that failed: the page draws it as nothing, and is not one to keep. */
function none<T>(nothing: T): T {
  readFailed();
  return nothing;
}

export async function fetchTournaments(eventId: string, apiUrl: string): Promise<Tournament[]> {
  if (!eventId) return [];
  try {
    const res = await fetch(`${apiUrl}/api/v1/events/${eventId}/tournaments`, {
      cache: 'no-store',
      headers: await requestLoginHeader(),
    });
    if (!res.ok) return none([]);
    return (await res.json()) as Tournament[];
  } catch {
    return none([]);
  }
}

export async function fetchWorkshops(eventSlug: string, apiUrl: string): Promise<PublicWorkshop[]> {
  try {
    const res = await fetch(
      `${apiUrl}/api/v1/events/${encodeURIComponent(eventSlug)}/public-workshops`,
      { cache: 'no-store', headers: await requestLoginHeader() },
    );
    if (!res.ok) return none([]);
    return (await res.json()) as PublicWorkshop[];
  } catch {
    return none([]);
  }
}

export async function fetchWorkshopBreaks(
  eventSlug: string,
  apiUrl: string,
): Promise<PublicWorkshopBreak[]> {
  try {
    const res = await fetch(
      `${apiUrl}/api/v1/events/${encodeURIComponent(eventSlug)}/public-workshop-breaks`,
      { cache: 'no-store', headers: await requestLoginHeader() },
    );
    if (!res.ok) return none([]);
    return (await res.json()) as PublicWorkshopBreak[];
  } catch {
    return none([]);
  }
}

export async function fetchVenues(eventSlug: string, apiUrl: string): Promise<PublicVenue[]> {
  try {
    const res = await fetch(
      `${apiUrl}/api/v1/events/slug/${encodeURIComponent(eventSlug)}/venues`,
      {
        cache: 'no-store',
        headers: await requestLoginHeader(),
      },
    );
    if (!res.ok) return none([]);
    return (await res.json()) as PublicVenue[];
  } catch {
    return none([]);
  }
}

export async function fetchParticipantsCounts(
  eventSlug: string,
  apiUrl: string,
): Promise<{ active: number; waitlist: number }> {
  try {
    const res = await fetch(
      `${apiUrl}/api/v1/events/${encodeURIComponent(eventSlug)}/participants`,
      { cache: 'no-store', headers: await requestLoginHeader() },
    );
    if (!res.ok) return none({ active: 0, waitlist: 0 });
    const rows = (await res.json()) as ParticipantRow[];
    // Distinct people: `active` if they have at least one active entry (a team
    // seat is always one, ruling 1246), else `waitlist`. Avoids double-counting
    // multi-tournament registrants.
    let active = 0;
    let waitlist = 0;
    for (const row of rows) {
      if (row.tournaments.some((t) => t.registrationState === 'active')) active += 1;
      else waitlist += 1;
    }
    return { active, waitlist };
  } catch {
    return none({ active: 0, waitlist: 0 });
  }
}

/**
 * The Event's live state, the first picture of the event home's "Live Now" +
 * "Schedule Highlights" (`highlightsOf` cuts it; `useLiveBoard` reads it again).
 *
 * This used to GET `events/:eventSlug/highlights`, which has never existed —
 * T-604 shipped this call and touched no api files. It 404'd, this returned [],
 * and both sections are `&&`-gated on length, so they silently vanished. They
 * have never rendered once, and the page looked intentional.
 *
 * `live-state` is the route that does exist: public, slug-accepting, and it
 * already filters to `running` + `scheduled` — exactly the two statuses
 * PublicHome splits on. Reusing it beats adding a fifth way to read event
 * matches.
 *
 * Behaviour note, deliberate: live-state returns one running + one next match
 * PER LICE, where the old intent was "next 5 scheduled event-wide". For a
 * spectator that is arguably better — one upcoming match per piste, rather than
 * five that might all be on the same piste. PublicHome still caps the upcoming
 * list at 5.
 */
export async function fetchLiveState(eventSlug: string, apiUrl: string): Promise<LiveState | null> {
  try {
    const res = await fetch(`${apiUrl}/api/v1/events/${eventSlug}/live-state`, {
      cache: 'no-store',
      headers: await requestLoginHeader(),
    });
    // No first picture: the browser's first read draws the block.
    return res.ok ? ((await res.json()) as LiveState) : none(null);
  } catch {
    return none(null);
  }
}
