import { describe, expect, it, vi } from 'vitest';
import { partitionEvents, type PublicEventLike } from './filter-events';

const ev = (overrides: Partial<PublicEventLike>): PublicEventLike => ({
  id: overrides.id ?? 'e1',
  name: overrides.name ?? '',
  status: overrides.status ?? 'published',
  city: overrides.city ?? null,
  country: overrides.country ?? null,
  organizations: overrides.organizations ?? null,
  ...overrides,
});

// The query-matching tests that used to live here are gone with the behaviour:
// filtering moved server-side to GET /events, and a second client-side
// implementation would only be able to disagree with it. Parsing/serializing
// the filter URL is covered by event-filters.test.ts.
describe('partitionEvents', () => {
  it('splits events into live / published / past by status', () => {
    const out = partitionEvents([
      ev({ id: 'r', status: 'running' }),
      ev({ id: 'p', status: 'published' }),
      ev({ id: 'c', status: 'completed' }),
    ]);
    expect(out.live.map((e) => e.id)).toEqual(['r']);
    expect(out.published.map((e) => e.id)).toEqual(['p']);
    expect(out.past.map((e) => e.id)).toEqual(['c']);
  });

  it('files a running Event under what is over once its last day is', () => {
    vi.useFakeTimers({ now: new Date('2026-07-13T05:00:00Z') });
    const zone = { status: 'running', timezone: 'Europe/Paris' };
    const out = partitionEvents([
      ev({ id: 'yesterday', end_date: '2026-07-12', ...zone }),
      ev({ id: 'today', end_date: '2026-07-13', ...zone }),
    ]);
    vi.useRealTimers();
    expect(out.live.map((e) => e.id)).toEqual(['today']);
    expect(out.past.map((e) => e.id)).toEqual(['yesterday']);
  });

  it('lists the next Event first in what is to come, and the last one first in what is over', () => {
    // As the server answers: the latest start first.
    const out = partitionEvents([
      ev({ id: 'far', status: 'published', start_date: '2027-09-04' }),
      ev({ id: 'next', status: 'published', start_date: '2027-02-06' }),
      ev({ id: 'recent', status: 'completed', start_date: '2026-11-07' }),
      ev({ id: 'old', status: 'completed', start_date: '2025-11-08' }),
    ]);
    expect(out.published.map((e) => e.id)).toEqual(['next', 'far']);
    expect(out.past.map((e) => e.id)).toEqual(['recent', 'old']);
  });

  it('drops statuses that belong to no section', () => {
    // draft / archived never reach the public list, but the partition must not
    // silently file them under one of the three headings if they ever do.
    const out = partitionEvents([
      ev({ id: 'd', status: 'draft' }),
      ev({ id: 'a', status: 'archived' }),
      ev({ id: 'p', status: 'published' }),
    ]);
    expect(out.live.length + out.past.length).toBe(0);
    expect(out.published.map((e) => e.id)).toEqual(['p']);
  });

  it('returns three empty sections for an empty list', () => {
    expect(partitionEvents([])).toEqual({ live: [], published: [], past: [] });
  });
});
