import { expect, test, type Page } from '@playwright/test';
import { DAY, EVENT_ID, ORG_SLUG, at, eventFixture } from './schedule-grid.fixture';
import { ADMIN, mockApi } from './schedule-grid.harness';

/**
 * The organiser's Workshop board with a real mouse. A synthetic event cannot show the first fault: a card
 * is draggable, and the browser starts its own drag from a press on the card's edge.
 */
const HALL = 'aaaaaaaa-0000-4000-8000-000000000001';
const workshop = (id: string, title: string, start: string, end: string) => ({
  id,
  slug: id,
  title,
  category: null,
  level: null,
  weapon: null,
  language: 'en',
  capacity: 12,
  durationMinutes: 60,
  status: 'published',
  color: null,
  coverImageUrl: null,
  venueId: null,
  venue: null,
  instructors: [],
  sessions: [
    {
      id: `${id}-session`,
      startsAt: at(start),
      endsAt: at(end),
      locationLabel: null,
      venueId: HALL,
      areaId: null,
      venue: { id: HALL, name: 'Hall' },
      area: null,
      capacity: 12,
      confirmedCount: 3,
      status: 'scheduled',
    },
  ],
});

test.use({ viewport: { width: 1400, height: 1400 } });

async function openBoard(page: Page, breaks: unknown[] = []) {
  const api = await mockApi(page);
  const reads: Record<string, unknown> = {
    [`/events/${EVENT_ID}`]: { ...eventFixture, start_date: DAY, end_date: DAY },
    [`/organizations/slug/${ORG_SLUG}`]: { id: 'org-1' },
    '/organizations/org-1/venues': [
      { id: HALL, name: 'Hall', hosts_workshop: true, venue_areas: null },
    ],
    [`/events/${EVENT_ID}/workshops`]: [
      workshop('dagger', 'Dagger', '09:00', '10:00'),
      workshop('messer', 'Messer', '14:00', '15:00'),
    ],
    [`/events/${EVENT_ID}/workshop-breaks`]: breaks,
    [`/events/${EVENT_ID}/workshop-instructor-busy`]: { busy: [] },
  };
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const read = Object.entries(reads).find(([suffix]) => path.endsWith(suffix));
    if (route.request().method() === 'GET' && read) return route.fulfill({ json: read[1] });
    return route.fallback();
  });
  await page.goto(`${ADMIN}/org/${ORG_SLUG}/events/${EVENT_ID}/workshops`);
  await page.getByRole('button', { name: 'Workshop schedule' }).click();
  /** The saves of a session: which one, from when to when. */
  const saves = () =>
    api.writes
      .filter((r) => r.method() === 'PATCH')
      .map((r) => {
        const { startTime, endTime } = r.postDataJSON() as { startTime: string; endTime: string };
        return [new URL(r.url()).pathname.split('/').pop(), startTime, endTime];
      });
  return { saves, card: (title: string) => page.locator('[role="button"]', { hasText: title }) };
}

test('pulling the edge of a card makes the session longer, and opens nothing', async ({ page }) => {
  const { saves, card } = await openBoard(page);
  const box = (await card('Dagger').boundingBox())!;
  const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3 };

  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  // The card is an hour high: half of it again, in small steps as a hand does.
  await page.mouse.move(edge.x, edge.y + box.height / 2, { steps: 12 });
  await page.mouse.up();

  await expect.poll(saves).toEqual([['dagger-session', at('09:00'), at('10:30')]]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('pulling the edge inwards ends on the card, and does not open its roster', async ({
  page,
}) => {
  const { saves, card } = await openBoard(page);
  const box = (await card('Dagger').boundingBox())!;
  const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3 };

  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y - box.height / 2, { steps: 12 });
  await page.mouse.up();

  await expect.poll(saves).toEqual([['dagger-session', at('09:00'), at('09:30')]]);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // A click on the card still opens it.
  await card('Messer').click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('a click on the edge saves nothing: its people would be told that it moved', async ({
  page,
}) => {
  const { saves, card } = await openBoard(page);
  const box = (await card('Dagger').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 3);
  await page.mouse.click(box.x + box.width / 2, box.y + 3);
  await page.waitForTimeout(300);
  expect(saves()).toEqual([]);
});

test('an edge pulled over a break leaves the session where it starts', async ({ page }) => {
  const pause = { id: 'pause', dayIndex: 0, startTime: '10:15', endTime: '10:45', label: 'Pause' };
  const { saves, card } = await openBoard(page, [pause]);
  const box = (await card('Dagger').boundingBox())!;
  const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3 };

  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y + box.height / 2, { steps: 12 });
  await page.mouse.up();

  await expect.poll(saves).toEqual([['dagger-session', at('09:00'), at('10:30')]]);
});
