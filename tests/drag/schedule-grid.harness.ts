import { expect, type Page, type Request } from '@playwright/test';
import {
  DAY,
  EVENT_ID,
  ORG_SLUG,
  eventFixture,
  lateScheduleFixture,
  licesFixture,
  meFixture,
  programmeFixture,
  sheetFixture,
  suggestionFixture,
  refereeCrewConflictsFixture,
  refereeMatchAssignmentsFixture,
  scheduleFixture,
} from './schedule-grid.fixture';
import { SINGLE_MATCH_PATCH, createPisteOccupancy, type OccupancyRow } from './piste-occupancy';
import { createRecordedChanges } from './recorded-changes';

/**
 * The plumbing behind tests/drag/schedule-grid.spec.ts: API mocking, the request
 * log the assertions read, and the synthetic drag gestures.
 *
 * Split out when the spec crossed the 400-line file cap. The cases belong
 * together — they are the only thing in the repo that mounts ScheduleGrid, and
 * splitting THEM would fragment the net rather than shorten a file.
 *
 * Root `tests/` sits outside typecheck and lint. Only `format:check` and the run
 * itself will tell you something here is broken.
 */

export const ADMIN = 'http://localhost:3003';
export const SCHEDULE_URL = `${ADMIN}/org/${ORG_SLUG}/events/${EVENT_ID}/schedule`;

export interface Harness {
  writes: Request[];
  /** URLs of single-Match `PATCH /matches/:id/schedule` writes. The board sends none. */
  scheduleWrites: () => string[];
  /** Bodies POSTed to the whole-day running-late endpoint. */
  delayWrites: () => Array<Record<string, unknown>>;
  /** Bodies POSTed to the run window's save, `POST /events/:id/schedule/run`. */
  runWrites: () => Array<Record<string, unknown>>;
  /** Bodies POSTed to the batch door, `POST /events/:id/schedule/placements`. */
  placementWrites: () => Array<Record<string, unknown>>;
  /** The rows of the `n`th of those bodies. */
  placementRows: (n: number) => Array<Record<string, unknown>>;
  /** The presses of Undo and Redo the server got, in order. */
  presses: () => string[];
  /** Where the fake server holds a bout now. Only with `occupancy`: it has no memory otherwise. */
  held: (matchId: string) => OccupancyRow | undefined;
  /** How many times a GET path suffix has been asked for. Lets a spec say "the
   *  board answered this from what it already had" rather than only that the
   *  answer appeared. */
  readCount: (pathSuffix: string) => number;
}

/** What a spec wants served instead of the defaults. */
export interface MockOptions {
  /** Overrides `scheduleFixture` — the running-late spec needs a late board. A
   *  function is asked on every read, so a spec can serve what the server holds
   *  after a write. */
  schedule?: unknown;
  lices?: unknown; // Overrides `licesFixture`, the two pistes.
  /** The answer a write to a path ending in the key gets, instead of a 200: a refusal. */
  writeAnswers?: Record<string, { status: number; json: unknown }>;
  /** A server with a memory (./piste-occupancy): a placement is refused when its
   *  piste is still held, and every `/schedule` read serves the moved state. */
  occupancy?: true;
  /** Overrides `eventFixture`, an Event of one day. */
  event?: unknown;
  /** Overrides `sheetFixture`, the planner's sheet as it is read. */
  sheet?: unknown;
  /** Overrides `refereeMatchAssignmentsFixture`: the person check serves its own sides. */
  personList?: unknown;
}

/** The GET payload for a bootstrap path, or null when this spec does not own it. */
export function readFixture(path: string, opts: MockOptions = {}): unknown | null {
  if (path.endsWith('/me')) return meFixture;
  if (path.endsWith(`/events/${EVENT_ID}/lices`)) return opts.lices ?? licesFixture;
  if (path.endsWith(`/events/${EVENT_ID}/schedule`)) {
    return typeof opts.schedule === 'function'
      ? (opts.schedule as () => unknown)()
      : (opts.schedule ?? scheduleFixture);
  }
  if (path.endsWith(`/events/${EVENT_ID}/programme`)) return programmeFixture;
  if (path.endsWith(`/events/${EVENT_ID}/schedule/changes`)) return { undo: null, redo: null };
  // The planner reads as the organiser (ruling 166b); `[]` is no sheet, it would say unloaded.
  if (path.endsWith(`/events/${EVENT_ID}/programme/planner/blocks`)) return programmeFixture;
  if (path.endsWith(`/events/${EVENT_ID}/programme/planner/sheet`)) {
    return { sheet: opts.sheet ?? sheetFixture, tournaments: [] };
  }
  // Both halves of the referee check. Unmocked they fall through to the `?? []`
  // in mockApi, and an array is not a crew payload — the board would raise a
  // "could not be read" banner in every spec in this file.
  if (path.endsWith(`/events/${EVENT_ID}/referee-match-assignments`)) {
    return opts.personList ?? refereeMatchAssignmentsFixture;
  }
  if (path.endsWith(`/events/${EVENT_ID}/referee-crew-conflicts`)) {
    return refereeCrewConflictsFixture;
  }
  // LiveNowBanner reads `state.lices.some(...)`; an empty object here takes the
  // whole page down before the grid even mounts.
  if (path.endsWith(`/events/${EVENT_ID}/live-state`)) {
    return { currentBlock: null, lices: [], nextBlock: null };
  }
  if (path.endsWith(`/events/${EVENT_ID}`)) return opts.event ?? eventFixture;
  return null;
}

/**
 * The response a write gets back. Shapes matter even for writes this spec does
 * not assert: the planner feeds a PUT's response straight into setBlocks, so a
 * bare `{}` crashes the page into its error boundary and every assertion below
 * would fail for a reason with nothing to do with dragging.
 */
export function writeFixture(path: string): unknown {
  if (path.endsWith('/programme/suggest')) return suggestionFixture;
  if (path.endsWith('/programme/config')) return sheetFixture;
  if (path.endsWith(`/events/${EVENT_ID}/programme`)) return programmeFixture;
  return {};
}

const SCHEDULE_PATH = `/events/${EVENT_ID}/schedule`;

export async function mockApi(page: Page, opts: MockOptions = {}): Promise<Harness> {
  // These specs read and use the panel beside the board, which a complete plan folds (UX U46).
  await page.addInitScript(() => {
    const key = 'myclash.schedule.panelCollapsed';
    if (window.localStorage.getItem(key) === null) window.localStorage.setItem(key, '0');
  });
  const writes: Request[] = [];
  const reads: string[] = [];
  // Seeded from the schedule this spec serves; from then on the model is the
  // schedule, so a read after a write shows what the write did.
  const model = opts.occupancy
    ? createPisteOccupancy(readFixture(SCHEDULE_PATH, opts) as OccupancyRow[])
    : null;
  const changes = model && createRecordedChanges(model, programmeFixture);

  await page.route('**/api/v1/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (request.method() !== 'GET') {
      writes.push(request);
      const answer = Object.entries(opts.writeAnswers ?? {}).find(([suffix]) =>
        path.endsWith(suffix),
      )?.[1];
      if (answer) return route.fulfill({ status: answer.status, json: answer.json });
      const body = () => (request.postDataJSON() ?? {}) as Record<string, unknown>;
      const answered = changes?.write(request.method(), new URL(request.url()), body(), () =>
        model!.judgeWrite(path, body()),
      );
      if (answered) return route.fulfill({ status: answered.status, json: answered.json });
      return route.fulfill({ status: 200, json: writeFixture(path) });
    }
    reads.push(path);
    if (model && path.endsWith(SCHEDULE_PATH)) return route.fulfill({ json: model.rows() });
    const listed = changes?.read(path);
    if (listed) return route.fulfill({ json: listed });
    // Anything unrecognised must still answer — an unrouted request stalls the
    // mount effect and the page never finishes loading.
    return route.fulfill({ json: readFixture(path, opts) ?? [] });
  });
  return requestLog(writes, reads, (id) => model?.rows().find((row) => row.id === id));
}

/** What the assertions read: the writes sent and the reads asked for, so far. */
function requestLog(writes: Request[], reads: string[], held: Harness['held']): Harness {
  /** The bodies of the writes whose path ends with `suffix`, in the order sent. */
  const bodiesTo = (suffix: string) =>
    writes
      .filter((r) => new URL(r.url()).pathname.endsWith(suffix))
      .map((r) => (r.postDataJSON() ?? {}) as Record<string, unknown>);
  const placements = () => bodiesTo(`${SCHEDULE_PATH}/placements`);

  return {
    writes,
    held,
    presses: () =>
      writes.flatMap((r) => /\/schedule\/changes\/[^/]+\/(undo|redo)$/.exec(r.url())?.[1] ?? []),
    readCount: (pathSuffix) => reads.filter((p) => p.endsWith(pathSuffix)).length,
    delayWrites: () => bodiesTo('/programme/delay'),
    runWrites: () => bodiesTo(`${SCHEDULE_PATH}/run`),
    placementWrites: placements,
    placementRows: (n) => (placements()[n]?.['placements'] ?? []) as Array<Record<string, unknown>>,
    scheduleWrites: () =>
      writes.map((r) => r.url()).filter((url) => SINGLE_MATCH_PATCH.test(new URL(url).pathname)),
  };
}

/** The draggable match card carrying `roundCode` — what the operator reads. */
export function card(page: Page, roundCode: string) {
  return page.locator('[draggable="true"]').filter({ hasText: roundCode }).first();
}

/**
 * The slot a rendered match actually occupies, resolved by matching its CSS
 * grid row against the drop cells' rows. This is the only honest way to name
 * "the cell that match is in" without reimplementing the axis geometry.
 */
export async function slotOfCard(page: Page, roundCode: string, liceId: string): Promise<number> {
  const slot = await page.evaluate(
    ([code, lice]) => {
      const el = [...document.querySelectorAll('[draggable="true"]')].find((e) =>
        (e.textContent ?? '').includes(code as string),
      ) as HTMLElement | undefined;
      if (!el) throw new Error(`no card for ${String(code)}`);
      const row = getComputedStyle(el).gridRowStart;
      const cell = [...document.querySelectorAll(`[data-lice-id="${lice}"][data-slot]`)].find(
        (c) => getComputedStyle(c as HTMLElement).gridRowStart === row,
      );
      if (!cell) throw new Error(`no cell on row ${row}`);
      return Number(cell.getAttribute('data-slot'));
    },
    [roundCode, liceId],
  );
  return slot;
}

/** The piste whose column a card of the Detailed grid is drawn in, or null when it is not on the grid. */
export function pisteOfCard(page: Page, roundCode: string): Promise<string | null> {
  return page.evaluate((code) => {
    const cells = [...document.querySelectorAll('[data-lice-id][data-slot]')];
    const el = [...(cells[0]?.parentElement?.querySelectorAll('[draggable="true"]') ?? [])].find(
      (e) => (e.textContent ?? '').includes(code),
    );
    if (!el) return null;
    const middle = el.getBoundingClientRect().left + el.getBoundingClientRect().width / 2;
    const cell = cells.find((c) => {
      const box = c.getBoundingClientRect();
      return box.left <= middle && middle <= box.right;
    });
    return cell?.getAttribute('data-lice-id') ?? null;
  }, roundCode);
}

/** Loads the grid and switches to the Detailed view, where the cells live. The
 *  schedule `opts` serves must still place LSW-P1-M1, the card it waits on. */
export async function openDetailedGrid(page: Page, opts: MockOptions = {}): Promise<Harness> {
  const harness = await mockApi(page, opts);
  await page.goto(SCHEDULE_URL);
  await expect(card(page, 'LSW-P1-M1')).toBeVisible();
  await page.getByRole('button', { name: 'Detailed grid' }).click();
  await expect(page.locator('[data-lice-id][data-slot]').first()).toBeAttached();
  return harness;
}

/**
 * Loads the board as it looks on a day that is running late.
 *
 * TWO things have to be true or the control is deliberately absent, and both
 * are the reason this needs its own opener. A piste must be measurably behind,
 * which takes a bout that has actually STARTED late — hence
 * `lateScheduleFixture`. And the board's active day must be TODAY, which the
 * fixture's fixed date never is, so the browser clock is pinned to it. Without
 * the clock the button simply never renders and the spec would pass or fail for
 * reasons unrelated to the delay.
 *
 * 11:00 Paris on the fixture day: M1 has just gone on, late, and M3 waits after it. Exactly one bar
 * (Lunch, 13:00) and two fights (M3, 11:00; M2, 12:00) sit after the cut.
 */
export const RUNNING_LATE_CUT = '11:00';

export async function openRunningLateBoard(page: Page): Promise<Harness> {
  // Paris is UTC+2 in June, so 09:00Z is 11:00 on the board's own clock.
  await page.clock.setFixedTime(new Date(`${DAY}T09:00:00.000Z`));
  const harness = await mockApi(page, { schedule: lateScheduleFixture });
  await page.goto(SCHEDULE_URL);
  await expect(card(page, 'LSW-P1-M2')).toBeVisible();
  return harness;
}

/**
 * Drives a drag from a match card onto one drop cell.
 *
 * Synthetic DragEvents rather than Playwright's `dragTo`: on this grid a real
 * native drag hangs Chromium's drag loop and the call never returns. React
 * attaches ordinary DOM listeners, so dispatching the same sequence runs
 * exactly the same handlers — which is the wiring under test.
 *
 * The cell is addressed by `data-lice-id` + `data-slot`. Those attributes exist
 * for this test: the cells are unlabelled siblings of the cards, positioned
 * only by inline grid coordinates, so otherwise a test would have to recompute
 * the axis layout to name one — and would break whenever that geometry moved.
 */
export async function dragCardToCell(
  page: Page,
  roundCode: string,
  liceId: string,
  slot: number,
): Promise<void> {
  await page.evaluate(
    ([code, lice, slotIndex]) => {
      const src = [...document.querySelectorAll('[draggable="true"]')].find((e) =>
        (e.textContent ?? '').includes(code as string),
      );
      const dst = document.querySelector(`[data-lice-id="${lice}"][data-slot="${slotIndex}"]`);
      if (!src) throw new Error(`no draggable card matching ${String(code)}`);
      if (!dst) throw new Error(`no drop cell for lice ${String(lice)} slot ${String(slotIndex)}`);
      const dataTransfer = new DataTransfer();
      const fire = (el: Element, type: string) =>
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      fire(src, 'dragstart');
      fire(dst, 'dragenter');
      fire(dst, 'dragover');
      fire(dst, 'drop');
      fire(src, 'dragend');
    },
    [roundCode, liceId, String(slot)],
  );
}

/**
 * Two drags started back to back with NO `dragend` between them, then a drop.
 *
 * That is the state a lost `dragend` leaves, and it is reachable in this app
 * without the operator doing anything odd: React owns the listener, so if the
 * dragged node unmounts mid-gesture — a realtime refetch landing, the now-marker
 * tick re-rendering the bars — the `dragend` goes with it and never fires.
 *
 * The board then holds a payload nobody cleared, and the NEXT drop acts on
 * whichever payload the drop handler happens to check first rather than on the
 * thing the operator is holding.
 */
export async function dragAfterAbandonedDrag(
  page: Page,
  abandonedText: string,
  roundCode: string,
  liceId: string,
  slot: number,
): Promise<void> {
  await page.evaluate(
    ([abandoned, code, lice, slotIndex]) => {
      const dst = document.querySelector(`[data-lice-id="${lice}"][data-slot="${slotIndex}"]`);
      if (!dst) throw new Error(`no drop cell for lice ${String(lice)} slot ${String(slotIndex)}`);
      // Scoped to the grid, not the document. The Configure planner in the left
      // panel renders its own draggable row per programme block — same labels,
      // an entirely different drag system — and an unscoped search finds that
      // one first, abandoning a drag the board never saw.
      const grid = dst.parentElement;
      if (!grid) throw new Error('drop cell has no grid parent');
      const draggables = [...grid.querySelectorAll('[draggable="true"]')];
      const first = draggables.find((e) => (e.textContent ?? '').includes(abandoned as string));
      const src = draggables.find((e) => (e.textContent ?? '').includes(code as string));
      if (!first) throw new Error(`no draggable on the grid matching ${String(abandoned)}`);
      if (!src) throw new Error(`no draggable card matching ${String(code)}`);
      const dataTransfer = new DataTransfer();
      const fire = (el: Element, type: string) =>
        el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
      fire(first, 'dragstart');
      // Deliberately no `dragend` on `first`.
      fire(src, 'dragstart');
      fire(dst, 'dragenter');
      fire(dst, 'dragover');
      fire(dst, 'drop');
      fire(src, 'dragend');
    },
    [abandonedText, roundCode, liceId, String(slot)],
  );
}

/**
 * The read count for `suffix` once reads have stopped for three and a half seconds.
 *
 * The harness's realtime socket always fails. The board opens its channel twice
 * (a placeholder until its pistes load, then the real one), each failure asks
 * `useRealtimeWithFallback` for a catch-up read, and the refetch gate debounces
 * them into one re-read about 2.5 s after the pistes load (measured 2.4 s). A
 * spec that counts re-reads must let that one land first or it counts it. The
 * sheet-save case in the spec stayed green with its own re-read deleted until it
 * waited here. The window was 2 s while a leaked read on the placeholder's CLOSED
 * came sooner (ruling 110a removed it).
 */
export async function settledReadCount(api: Harness, suffix: string): Promise<number> {
  let count = api.readCount(suffix);
  let changedAt = Date.now();
  await expect
    .poll(
      () => {
        const now = api.readCount(suffix);
        if (now !== count) {
          count = now;
          changedAt = Date.now();
        }
        return Date.now() - changedAt;
      },
      { timeout: 15_000, intervals: [200] },
    )
    .toBeGreaterThanOrEqual(3_500);
  return count;
}

/**
 * A card ON THE DETAILED GRID carrying `roundCode`, and nothing else.
 *
 * `card()` searches the whole page, and a bout sent back to the Unscheduled panel
 * becomes a chip there that is draggable and shows the same round code — so
 * "the card left the grid" can only be asked of the grid. The cards share one
 * parent with the drop cells, which is what this scopes to.
 */
export function gridCard(page: Page, roundCode: string) {
  return page
    .locator('[data-lice-id][data-slot]')
    .first()
    .locator('..')
    .locator('[draggable="true"]')
    .filter({ hasText: roundCode });
}

/**
 * Drags a Detailed-grid card onto the Unscheduled panel.
 *
 * Only a Detailed card (or a panel chip) starts a single-bout drag; a block-view
 * card starts a block drag, which the panel's drop ignores. The drop is fired on
 * the panel's "all placed" line, and bubbles to the panel's own drop handler — so
 * it works only while every bout is placed and that line is showing.
 */
export async function dropCardOnPanel(page: Page, roundCode: string): Promise<void> {
  await page.evaluate((code) => {
    const cell = document.querySelector('[data-lice-id][data-slot]');
    const src = [...(cell?.parentElement?.querySelectorAll('[draggable="true"]') ?? [])].find((e) =>
      (e.textContent ?? '').includes(code),
    );
    const dst = [...document.querySelectorAll('p')].find(
      (e) => e.textContent === 'All matches placed on the grid.',
    );
    if (!src) throw new Error(`no grid card matching ${code}`);
    if (!dst) throw new Error('no Unscheduled panel drop line');
    const dataTransfer = new DataTransfer();
    const fire = (el: Element, type: string) =>
      el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));
    fire(src, 'dragstart');
    fire(dst, 'dragenter');
    fire(dst, 'dragover');
    fire(dst, 'drop');
    fire(src, 'dragend');
  }, roundCode);
}
