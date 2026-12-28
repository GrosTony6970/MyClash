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

const PAUSE = {
  id: 'pause',
  dayIndex: 0,
  startTime: '10:15',
  endTime: '10:45',
  label: 'Pause',
  color: null,
};

test.use({ viewport: { width: 1400, height: 1400 } });

async function openBoard(page: Page, breaks: unknown[] = [], daggerEnds = '10:00') {
  const api = await mockApi(page);
  const reads: Record<string, unknown> = {
    [`/events/${EVENT_ID}`]: { ...eventFixture, start_date: DAY, end_date: DAY },
    [`/organizations/slug/${ORG_SLUG}`]: { id: 'org-1' },
    '/organizations/org-1/venues': [
      { id: HALL, name: 'Hall', hosts_workshop: true, venue_areas: null },
    ],
    [`/events/${EVENT_ID}/workshops`]: [
      workshop('dagger', 'Dagger', '09:00', daggerEnds),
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
  // A click before the page is live does nothing, on a busy machine.
  await expect(async () => {
    await page.getByRole('button', { name: 'Workshop schedule' }).click();
    await expect(page.locator('main [draggable][role="button"]').first()).toBeVisible({
      timeout: 1000,
    });
  }).toPass();
  /** The saves of a session: which one, from when to when. */
  const saves = () =>
    api.writes
      .filter((r) => r.method() === 'PATCH')
      .map((r) => {
        const { startTime, endTime } = r.postDataJSON() as { startTime: string; endTime: string };
        return [new URL(r.url()).pathname.split('/').pop(), startTime, endTime];
      });
  const writes = () =>
    api.writes.map((r) => `${r.method()} ${new URL(r.url()).pathname.split('/').pop()}`);
  return {
    saves,
    writes,
    card: (title: string) => page.locator('[role="button"]', { hasText: title }),
  };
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
  const { saves, card } = await openBoard(page, [PAUSE]);
  const box = (await card('Dagger').boundingBox())!;
  const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3 };

  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y + box.height / 2, { steps: 12 });
  await page.mouse.up();

  await expect.poll(saves).toEqual([['dagger-session', at('09:00'), at('10:30')]]);
});

test('a click on the name of a break opens it, and a pull from the name moves it', async ({
  page,
}) => {
  const { writes } = await openBoard(page, [PAUSE]);
  const bar = (await page.getByText('Pause', { exact: false }).last().boundingBox())!;
  const at_ = { x: bar.x + 20, y: bar.y + bar.height / 2 };
  await page.mouse.click(at_.x, at_.y);
  // Its Edit button opens the same window (ruling 1879). Nothing is saved by it.
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(writes()).toEqual([]);

  await page.mouse.move(at_.x, at_.y);
  await page.mouse.down();
  await page.mouse.move(at_.x, at_.y + 120, { steps: 10 });
  await page.mouse.up();
  await expect.poll(writes).toEqual(['PATCH pause']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('Enter on the ✕ of a card takes the session off, and opens no roster', async ({ page }) => {
  const { writes, card } = await openBoard(page);
  await card('Dagger').getByRole('button', { name: 'Unschedule' }).focus();
  await page.keyboard.press('Enter');
  await expect.poll(writes).toEqual(['DELETE dagger-session']);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// The session runs 09:00 to 09:50: snapped to a quarter of an hour, it would end at 09:45.
test('a hand that shakes on the edge changes nothing', async ({ page }) => {
  const { saves, card } = await openBoard(page, [], '09:50');
  const box = (await card('Dagger').boundingBox())!;
  for (const y of [box.y + box.height - 3, box.y + 3]) {
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2, y + 1);
    await page.mouse.up();
  }
  await page.waitForTimeout(300);
  expect(saves()).toEqual([]);
});

test('a break under a session keeps its own buttons', async ({ page }) => {
  await openBoard(page, [{ ...PAUSE, startTime: '09:15', endTime: '09:45' }]);
  await page.getByText('Pause', { exact: true }).last().hover();
  await page.getByRole('button', { name: 'Edit block' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('an edge pulled into a break can be pulled back', async ({ page }) => {
  const { saves, card } = await openBoard(page, [{ ...PAUSE, startTime: '09:45' }]);
  const box = (await card('Dagger').boundingBox())!;
  const edge = { x: box.x + box.width / 2, y: box.y + box.height - 3 };
  await page.mouse.move(edge.x, edge.y);
  await page.mouse.down();
  await page.mouse.move(edge.x, edge.y - box.height / 2, { steps: 12 });
  await page.mouse.up();
  await expect.poll(saves).toEqual([['dagger-session', at('09:00'), at('09:30')]]);
});

// The day ends at 19:00. The board used to pull the card back to 18:00: saved where nobody put it, with no
// word and no "End this day at 20:00".
test('a session dropped past the end of the day is sent where it was dropped', async ({ page }) => {
  const { saves, card } = await openBoard(page);
  await card('Messer').evaluate((element, halfPastSix) => {
    const column = element.parentElement!;
    const row = element.getBoundingClientRect().height / 12;
    const clientY = column.getBoundingClientRect().top + halfPastSix * row;
    const dataTransfer = new DataTransfer();
    const fire = (target: Element, type: string, y: number) =>
      target.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, clientY: y }),
      );
    // Grabbed by its top edge: the card lands where it is held.
    fire(element, 'dragstart', element.getBoundingClientRect().top);
    fire(column, 'dragover', clientY);
    fire(column, 'drop', clientY);
    fire(element, 'dragend', clientY);
    // Rows of five minutes after 08:00.
  }, 126);
  await expect.poll(saves).toEqual([['messer-session', at('18:30'), at('19:30')]]);
});
