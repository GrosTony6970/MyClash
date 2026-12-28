import { afterEach, expect, it, vi } from 'vitest';
import { fetchEvents } from './sitemap';

afterEach(() => vi.unstubAllGlobals());

/** `GET /events` as the API answers it: the latest start first, 100 at most, `to` included. */
function api(events: Array<{ slug: string; start_date: string }>) {
  const asked = vi.fn(async (url: string) => {
    const to = new URL(url).searchParams.get('to');
    const page = events.filter((e) => !to || e.start_date <= to).slice(0, 100);
    return new Response(JSON.stringify(page));
  });
  vi.stubGlobal('fetch', asked);
  return asked;
}
const day = (n: number) =>
  new Date(Date.UTC(2027, 0, 1) - n * 86_400_000).toISOString().slice(0, 10);

it('reads every Event, two of one day at the end of a page included', async () => {
  // Event 99 and 100 start on the same day: the first page ends between them.
  const events = Array.from({ length: 230 }, (_, n) => ({
    slug: `e-${n}`,
    start_date: day(n === 100 ? 99 : n),
  }));
  const asked = api(events);
  const read = await fetchEvents('http://api.test');
  expect(new Set(read.map((e) => e.slug)).size).toBe(230);
  expect(asked).toHaveBeenCalledTimes(3);
});

it('ends when one day alone fills a page', async () => {
  const asked = api(
    Array.from({ length: 150 }, (_, n) => ({ slug: `e-${n}`, start_date: day(0) })),
  );
  await fetchEvents('http://api.test');
  expect(asked).toHaveBeenCalledTimes(2);
});
