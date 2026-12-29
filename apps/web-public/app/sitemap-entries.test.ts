import { describe, expect, it } from 'vitest';
import { buildSitemapEntries, EMPTY_SITEMAP_SOURCES, type SitemapSources } from './sitemap-entries';
import { buildRobotsRules } from './robots-rules';

const ORIGIN = 'https://app.myclash.fr';

const SOURCES = {
  events: [
    { slug: 'lyon-open-2026', start_date: '2026-06-01', end_date: '2026-06-02' },
    { slug: 'paris-cup-2024', start_date: '2024-03-10', end_date: '2024-03-11' },
  ],
  leagues: [{ slug: 'ligue-aura' }],
  organizers: [{ slug: 'garde-noire' }],
  fighters: [{ slug: 'jean-dupont' }],
};

function urls(sources: SitemapSources = SOURCES): string[] {
  return buildSitemapEntries(ORIGIN, sources).map((entry) => entry.url);
}

describe('buildSitemapEntries', () => {
  it('emits absolute URLs on the configured origin', () => {
    // A relative entry is silently dropped by every crawler, so an entire
    // sitemap can be "delivered" and index nothing.
    for (const url of urls()) {
      expect(() => new URL(url)).not.toThrow();
      expect(url.startsWith(`${ORIGIN}/`)).toBe(true);
    }
  });

  it('includes the hubs with no data at all', () => {
    // The static routes must not depend on a fetch succeeding: an API outage
    // during a revalidate would otherwise publish an empty sitemap.
    expect(urls(EMPTY_SITEMAP_SOURCES)).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/organisers`,
      `${ORIGIN}/leagues`,
      `${ORIGIN}/fighters`,
    ]);
  });

  it('includes PAST events, not only upcoming ones', () => {
    // A finished event's results are the most durable thing this platform
    // publishes and what people search for months later.
    expect(urls()).toContain(`${ORIGIN}/e/paris-cup-2024/home`);
  });

  it('includes leagues and organisers', () => {
    expect(urls()).toContain(`${ORIGIN}/leagues/ligue-aura`);
    expect(urls()).toContain(`${ORIGIN}/o/garde-noire`);
  });

  it('skips rows with a blank slug rather than emitting a bare collection URL', () => {
    // `${origin}/e/` would be a 404 in the sitemap, which crawlers count
    // against the whole map. Every slug column is NOT NULL with no shape check,
    // so a blank one is the case that can reach this.
    const built = urls({
      events: [{ slug: '', start_date: '2026-06-01', end_date: '2026-06-02' }],
      leagues: [{ slug: '' }],
      organizers: [{ slug: '' }],
      fighters: [{ slug: '' }],
    });
    expect(built).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/organisers`,
      `${ORIGIN}/leagues`,
      `${ORIGIN}/fighters`,
    ]);
  });

  it('skips rows with no slug, from a malformed network answer', () => {
    // The columns cannot hold one, but `SitemapSources` types what a fetch
    // returned, and a malformed or older answer can leave the field out.
    const built = urls({
      events: [{ slug: null }, { slug: undefined }],
      leagues: [{ slug: null }],
      organizers: [{ slug: null }],
      fighters: [{ slug: null }, { slug: undefined }],
    });
    expect(built).toEqual([
      `${ORIGIN}/`,
      `${ORIGIN}/organisers`,
      `${ORIGIN}/leagues`,
      `${ORIGIN}/fighters`,
    ]);
  });

  it('dedupes a slug that arrives twice', () => {
    const built = urls({
      ...SOURCES,
      events: [...SOURCES.events, SOURCES.events[0]!],
    });
    expect(built.filter((u) => u.endsWith('/e/lyon-open-2026/home'))).toHaveLength(1);
  });

  it("carries a real lastModified: the event's last day", () => {
    // `start_date` and `end_date` are NOT NULL DATE columns (0001, 0223), so
    // the API always sends both as `YYYY-MM-DD`.
    const [event] = buildSitemapEntries(ORIGIN, SOURCES).filter((e) =>
      e.url.endsWith('/e/lyon-open-2026/home'),
    );
    expect(event?.lastModified?.toISOString()).toBe('2026-06-02T00:00:00.000Z');
  });

  it('falls back to the first day when an answer has no last day', () => {
    const event = buildSitemapEntries(ORIGIN, {
      ...EMPTY_SITEMAP_SOURCES,
      events: [{ slug: 'a', start_date: '2026-06-01', end_date: null }],
    }).find((e) => e.url === `${ORIGIN}/e/a/home`);
    expect(event?.lastModified?.toISOString()).toBe('2026-06-01T00:00:00.000Z');
  });

  it('carries no lastModified at all when a malformed answer has no real date', () => {
    // An Invalid Date serializes to null and invalidates the entry; better to
    // omit the field than to emit a broken one.
    const entries = buildSitemapEntries(ORIGIN, {
      ...EMPTY_SITEMAP_SOURCES,
      events: [{ slug: 'a', start_date: 'not-a-date', end_date: null }],
    });
    const entry = entries.find((e) => e.url === `${ORIGIN}/e/a/home`);
    expect(entry).toBeDefined();
    expect(entry!.lastModified).toBeUndefined();
  });

  it('lists no URL that robots disallows', () => {
    // A URL that is both mapped and disallowed is a contradiction crawlers
    // report as an error. These two files have to agree, and this is the only
    // place that checks they do.
    const [rule] = buildRobotsRules(ORIGIN).rules;
    for (const url of urls()) {
      const path = new URL(url).pathname;
      for (const blocked of rule?.disallow ?? []) {
        expect(path.startsWith(blocked) && blocked !== '/').toBe(false);
      }
    }
  });

  it('lists no personal-space or auth URL', () => {
    for (const url of urls()) {
      const path = new URL(url).pathname;
      for (const forbidden of ['/me', '/login', '/reset-password', '/notifications']) {
        expect(path.startsWith(forbidden)).toBe(false);
      }
    }
  });
});

describe('indexable fighters', () => {
  it('lists a fighter the API returned as indexable', () => {
    const built = buildSitemapEntries(ORIGIN, {
      ...EMPTY_SITEMAP_SOURCES,
      fighters: [{ slug: 'jean-dupont' }],
    }).map((e) => e.url);
    expect(built).toContain(`${ORIGIN}/fighters/jean-dupont`);
  });

  it('lists the directory hub even with no indexable fighter', () => {
    // search_indexable defaults FALSE, so on day one the fighter section is
    // empty by design. The hub itself is still worth crawling.
    const built = buildSitemapEntries(ORIGIN, EMPTY_SITEMAP_SOURCES).map((e) => e.url);
    expect(built).toContain(`${ORIGIN}/fighters`);
    expect(built.filter((u) => u.startsWith(`${ORIGIN}/fighters/`))).toHaveLength(0);
  });

  it('never invents a fighter URL from a blank or missing slug', () => {
    const built = buildSitemapEntries(ORIGIN, {
      ...EMPTY_SITEMAP_SOURCES,
      fighters: [{ slug: null }, { slug: '' }],
    }).map((e) => e.url);
    expect(built).not.toContain(`${ORIGIN}/fighters/`);
  });
});
