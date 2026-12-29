/**
 * The public pages over an API that is down, or answers only in part: never "not found", never "none".
 */
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const answers = vi.hoisted(() => new Map<string, unknown>());
const marks = vi.hoisted(() => ({ failed: false }));
vi.mock('@myclash/api-client', () => ({
  apiRequest: async (_url: string, path: string) => {
    for (const [start, data] of answers)
      if (path.startsWith(start))
        return data === 'down' ? { ok: false, kind: 'network' } : { ok: true, data };
    return { ok: false, kind: 'http', status: 404 };
  },
}));
vi.mock('@/lib/page-reads', () => ({
  readFailed: () => {
    marks.failed = true;
  },
  everyReadCame: () => !marks.failed,
}));
vi.mock('@myclash/next-i18n/server', () => ({
  getServerT: async () => (key: string) => key,
  resolveServerLocale: async () => 'en',
}));
// Their own tests hold them: here only whether the page draws the part.
vi.mock('@/components/PartsNotLoaded', () => ({
  PartsNotLoaded: () => (marks.failed ? <p>PARTS NOT LOADED</p> : null),
}));
vi.mock('./_components/FollowOrganizerButton', () => ({ FollowOrganizerButton: () => null }));
vi.mock('./leagues/[slug]/StandingsGroups', () => ({ StandingsGroups: () => <p>STANDINGS</p> }));
vi.mock('./leagues/[slug]/ClubStandingsSection', () => ({ ClubStandingsSection: () => null }));
vi.mock('./leagues/[slug]/LeagueReportCsv', () => ({ LeagueReportCsv: () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NOT FOUND');
  },
}));

import ClubPage from './clubs/[slug]/page';
import LeaguesPage from './leagues/page';
import LeaguePage from './leagues/[slug]/page';
import OrganizerPage from './o/[slug]/page';

const params = Promise.resolve({ slug: 'lyon' });
const draw = async (page: Promise<ReactNode>) => renderToStaticMarkup(await page);
const ORGANISER = { id: 'o-1', slug: 'lyon', name: 'Lyon AMHE', followerCount: 3 };
const LEAGUE = { id: 'l-1', name: 'Classement 2026', season_year: 2026 };

beforeEach(() => {
  answers.clear();
  marks.failed = false;
});

describe('a page whose own read failed', () => {
  it.each([
    ['Club', () => ClubPage({ params }), '/api/v1/clubs/'],
    ['League', () => LeaguePage({ params }), '/api/v1/leagues/'],
    ['organiser', () => OrganizerPage({ params }), '/api/v1/organizations/'],
    ['list of Leagues', () => LeaguesPage(), '/api/v1/leagues'],
  ])('of a %s is the error page, never "not found"', async (_what, page, path) => {
    answers.set(path, 'down');
    await expect(draw(page())).rejects.toThrow('failed');
  });

  it('is "not found" when the API says there is none', async () => {
    expect(await draw(ClubPage({ params }))).toContain('publicApp.clubs.notFoundTitle');
    expect(await draw(OrganizerPage({ params }))).toContain('publicApp.organizer.notFoundTitle');
    await expect(draw(LeaguePage({ params }))).rejects.toThrow('NOT FOUND');
  });
});

describe('the page of an organiser', () => {
  it('counts no Event and says a part is missing when the Events were not read', async () => {
    answers.set('/api/v1/organizations/', ORGANISER);
    answers.set('/api/v1/events', 'down');
    const html = await draw(OrganizerPage({ params }));
    expect(html).toContain('Lyon AMHE');
    expect(html).toContain('PARTS NOT LOADED');
    expect(html).not.toContain('publicApp.organizer.eventCount');
    expect(html).not.toContain('publicApp.organizer.noUpcoming');
  });

  it('names the country, and marks a club Event', async () => {
    answers.set('/api/v1/organizations/', ORGANISER);
    const event = { slug: 'a', name: 'A', status: 'published', city: 'Lyon', country: 'FR' };
    answers.set('/api/v1/events', [event]);
    const plain = await draw(OrganizerPage({ params }));
    expect(plain).toContain('Lyon, France');
    expect(plain).not.toContain('publicApp.eventKind.clubBadge');
    answers.set('/api/v1/events', [{ ...event, event_kind: 'club' }]);
    expect(await draw(OrganizerPage({ params }))).toContain('publicApp.eventKind.clubBadge');
  });

  it('says "none" when there is none', async () => {
    answers.set('/api/v1/organizations/', ORGANISER);
    answers.set('/api/v1/events', []);
    const html = await draw(OrganizerPage({ params }));
    expect(html).toContain('publicApp.organizer.noUpcoming');
    expect(html).not.toContain('PARTS NOT LOADED');
  });
});

describe('the page of a League', () => {
  const part = (name: string) => `/api/v1/leagues/l-1/${name}`;
  const seed = (standings: unknown) => {
    answers.set(part('standings'), standings);
    answers.set(part('club-standings'), { clubs: [], unaffiliated: null });
    answers.set(part('member-events'), []);
    answers.set('/api/v1/leagues/lyon', LEAGUE);
  };

  it('never says "no standings yet" when they were not read', async () => {
    seed('down');
    const html = await draw(LeaguePage({ params }));
    expect(html).toContain('PARTS NOT LOADED');
    expect(html).not.toContain('publicApp.leagues.empty');
  });

  it('says it when there are none', async () => {
    seed({ league: LEAGUE, columns: [], rows: [] });
    const html = await draw(LeaguePage({ params }));
    expect(html).toContain('publicApp.leagues.empty');
    expect(html).not.toContain('PARTS NOT LOADED');
  });
});
