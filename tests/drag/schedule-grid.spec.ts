import { test, expect } from '@playwright/test';
import { LICE_A, LICE_B, MATCH_1, MATCH_2 } from './schedule-grid.fixture';
import {
  RUNNING_LATE_CUT,
  SCHEDULE_URL,
  card,
  dragAfterAbandonedDrag,
  dragCardToCell,
  mockApi,
  settledReadCount,
  openDetailedGrid,
  openRunningLateBoard,
  slotOfCard,
} from './schedule-grid.harness';
import { openRunBlocks } from './stateful-board';

/**
 * The schedule grid's DRAG WIRING, in a real browser, per commit.
 *
 * WHY THIS EXISTS: the drag *arithmetic* is well covered — 13 unit files over
 * the pure modules. What has never had a test is the DOM wiring around it: the
 * drag payload, the drop-target resolution, the undo history, and which request
 * a gesture finally emits. That wiring is exactly what the grid.tsx split moves,
 * so without this the refactor would have nothing catching a regression.
 *
 * It asserts the REQUEST a gesture produces, not the component's internals.
 * That is the contract the split has to preserve; asserting anything finer would
 * break on a behaviour-preserving refactor and get deleted, which is how safety
 * nets die.
 *
 * Every API call is mocked (see ./schedule-grid.harness), so this runs in the
 * existing per-commit Playwright job with no API and no database. The prod suite
 * in tests/e2e needs a deployed stack and runs nightly — a net that reds a day
 * after the commit that broke it cannot protect a refactor.
 */

test.describe('schedule grid drag layer', () => {
  // The grid is a desktop workspace. At the default 1280x720 the match cards
  // land below the fold, where `document.elementFromPoint` answers null and a
  // drag cannot start at all — silently doing nothing rather than failing.
  test.use({ viewport: { width: 1680, height: 1600 } });

  test('renders every fixture match, piste and break bar', async ({ page }) => {
    await mockApi(page);
    await page.goto(SCHEDULE_URL);

    await expect(card(page, 'LSW-P1-M1')).toBeVisible();
    await expect(card(page, 'LSW-P1-M2')).toBeVisible();
    await expect(page.getByText('Piste 1').first()).toBeVisible();
    await expect(page.getByText('Piste 2').first()).toBeVisible();
    await expect(page.getByText('Lunch (13:00–14:00)')).toBeVisible();
  });

  /**
   * The planner saves its sheet as the organiser types, and the board re-reads
   * after the save. It must re-read WITHOUT remounting: the planner is rendered
   * inside the grid, so a remount would take away the box being typed in. The
   * box keeping focus through the save is what proves there was no remount.
   */
  test('saving the planner sheet re-reads the board and keeps the planner mounted', async ({
    page,
  }) => {
    const api = await mockApi(page);
    const realtimeDropped = page.waitForEvent('console', {
      predicate: (message) => message.text().includes('[realtime] dropped'),
    });
    await page.goto(SCHEDULE_URL);
    await expect(card(page, 'LSW-P1-M1')).toBeVisible();
    const poolLength = page.getByLabel('Pool Match duration (min)', { exact: true });
    await expect(poolLength).toHaveValue('5');
    const sheetWrites = () =>
      api.writes
        .filter((r) => new URL(r.url()).pathname.endsWith('/programme/config'))
        .map((r) => (r.postDataJSON() ?? {}) as Record<string, unknown>);
    // A delta, counted only once the board has stopped reading on its own.
    await realtimeDropped;
    const readsBefore = await settledReadCount(api, '/schedule');

    await poolLength.fill('7');

    await expect.poll(() => sheetWrites().length).toBe(1);
    expect(sheetWrites()[0]).toMatchObject({ poolMatchDurationMinutes: 7 });
    await expect.poll(() => api.readCount('/schedule')).toBeGreaterThan(readsBefore);
    await expect(poolLength).toBeFocused();
    await expect(poolLength).toHaveValue('7');
    expect(sheetWrites()).toHaveLength(1);

    // Save remounts the planner, not the sheet above it: no re-read to restore the 5 (ruling 166b).
    const [sheetReads, licesReads] = [api.readCount('/planner/sheet'), api.readCount('/lices')];
    expect(Math.min(sheetReads, api.readCount('/planner/blocks'))).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Save programme' }).click();
    await expect.poll(() => api.readCount('/lices')).toBeGreaterThan(licesReads);
    await expect(poolLength).toHaveValue('7');
    expect(api.readCount('/planner/sheet')).toBe(sheetReads);
  });

  /**
   * The core contract. A drop re-times the DRAGGED match onto the cell's piste
   * and time, in one save of one row carrying both fields.
   *
   * The six drag-payload refs are mutually nulled by hand at six sites today;
   * the failure that guards against is a stale ref naming the wrong match, so
   * the id in the row is the assertion that matters most here.
   */
  test('dropping a match on an empty cell re-times exactly that match', async ({ page }) => {
    const api = await openDetailedGrid(page);

    // Well clear of M2, so nothing is displaced and the count is unambiguous.
    const empty = (await slotOfCard(page, 'LSW-P1-M2', LICE_B)) + 24;
    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, empty);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    const rows = api.placementRows(0);

    expect(rows.map((r) => r['matchId'])).toEqual([MATCH_1]);
    // A piste and an instant, both present. A drop sending only one would move
    // the card on screen and half-move it in the database.
    expect(Object.keys(rows[0]!).sort()).toEqual(['liceId', 'matchId', 'pinned', 'scheduledAt']);
    expect(rows[0]!['liceId']).toBe(LICE_B);
    expect(typeof rows[0]!['scheduledAt']).toBe('string');
    expect(api.scheduleWrites()).toEqual([]);
  });

  /** The piste that lands is the drop target's, not the one the match came from. */
  test('a drop carries the target cell piste, not the source piste', async ({ page }) => {
    const api = await openDetailedGrid(page);

    // M2 starts on lice B; drop it onto lice A, clear of M1.
    const empty = (await slotOfCard(page, 'LSW-P1-M1', LICE_A)) + 24;
    await dragCardToCell(page, 'LSW-P1-M2', LICE_A, empty);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    const rows = api.placementRows(0);
    expect(rows.map((r) => r['matchId'])).toEqual([MATCH_2]);
    expect(rows[0]!['liceId']).toBe(LICE_A);
  });

  /**
   * Dropping onto a slot another match already occupies CASCADES: the dragged
   * match takes the slot and the occupant is pushed clear, and both rows are
   * written in one save (`placeWithShift` → `savePlacements`).
   *
   * This is the assertion most worth having before the split, because the
   * cascade is the part a refactor is most likely to drop — losing it is
   * invisible on screen for the dragged card and leaves the lice double-booked
   * in the database, which is exactly what `20-schedule.spec.ts` forbids the
   * generator from producing.
   *
   * The occupied slot is READ from the rendered grid. An earlier version of
   * this spec computed it from an assumed 09:00 axis origin, landed on an empty
   * cell, and passed while asserting the opposite behaviour.
   */
  test('dropping on an occupied slot cascades the occupant out of the way', async ({ page }) => {
    const api = await openDetailedGrid(page);

    const occupied = await slotOfCard(page, 'LSW-P1-M2', LICE_B);
    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, occupied);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    const rows = api.placementRows(0);

    // Both the dragged match and the displaced occupant are written.
    expect(rows.map((r) => r['matchId']).sort()).toEqual([MATCH_1, MATCH_2].sort());
    // Both land on the target lice, and neither is left without a time.
    for (const row of rows) {
      expect(row['liceId']).toBe(LICE_B);
      expect(typeof row['scheduledAt']).toBe('string');
    }
    // The occupant is pushed LATER than the dragged match, not on top of it.
    const dragged = rows.find((r) => r['matchId'] === MATCH_1)!;
    const displaced = rows.find((r) => r['matchId'] === MATCH_2)!;
    expect(String(displaced['scheduledAt']) > String(dragged['scheduledAt'])).toBe(true);
  });

  /**
   * A drop acts on what the operator is HOLDING, never on something they let go
   * of earlier.
   *
   * The board used to track the dragged thing in six separate refs, each
   * drag-start site nulling whichever others it remembered. The Detailed view's
   * match card nulled none of them, and the drop handler tested the programme-bar
   * ref first — so abandoning a bar drag and then dragging a fight moved the BAR,
   * cascading every later match on the day, while the fight stayed put.
   *
   * Delete the payload union and this reds: zero placement saves, one block move.
   */
  test('a drop ignores a payload left behind by an abandoned drag', async ({ page }) => {
    const api = await openDetailedGrid(page);

    const empty = (await slotOfCard(page, 'LSW-P1-M2', LICE_B)) + 24;
    await dragAfterAbandonedDrag(page, 'Lunch', 'LSW-P1-M1', LICE_B, empty);

    await expect.poll(() => api.placementWrites().length).toBe(1);
    expect(api.placementRows(0).map((r) => r['matchId'])).toEqual([MATCH_1]);
    // And the abandoned bar did not move — that write is the failure mode, so
    // its absence is the assertion, not a side note.
    const blockMoves = api.writes.filter((r) => new URL(r.url()).pathname.endsWith('/move'));
    expect(blockMoves).toHaveLength(0);
  });

  /**
   * Ctrl+Z puts the fight back where it was — and leaves the rest of the board
   * alone.
   *
   * The second half is the one worth having. The keyboard listener is registered
   * once with an empty dependency array, and the optimistic update it reaches
   * rewrites the whole `matches` array — so an undo that resolved a stale copy
   * of it would emit exactly the right save and blank the board. That is
   * invisible to any assertion about the request, which is all the other cases
   * here check.
   */
  test('Ctrl+Z restores the moved fight without emptying the board', async ({ page }) => {
    const api = await openDetailedGrid(page);

    const empty = (await slotOfCard(page, 'LSW-P1-M2', LICE_B)) + 24;
    await dragCardToCell(page, 'LSW-P1-M1', LICE_B, empty);
    await expect.poll(() => api.placementWrites().length).toBe(1);

    await page.keyboard.press('Control+z');

    await expect.poll(() => api.placementWrites().length).toBe(2);
    const undone = api.placementRows(1);
    expect(undone.map((r) => r['matchId'])).toEqual([MATCH_1]);
    expect(undone[0]!['liceId']).toBe(LICE_A);

    await expect(card(page, 'LSW-P1-M1')).toBeVisible();
    await expect(card(page, 'LSW-P1-M2')).toBeVisible();
  });

  /**
   * Ctrl+Z reaches a deleted bar.
   *
   * It could not before. There were two undo systems that ignored each other:
   * the toolbar buttons and the keyboard drove one stack that only knew about
   * drag placements, while a deleted bar went into a separate slot that only the
   * 6-second toast could reach — and once that toast expired the delete was
   * unrecoverable, because the toast WAS the history for it.
   *
   * Collapse the two back into separate stores and this reds: the keypress finds
   * an empty history and no block is re-created.
   */
  test('Ctrl+Z re-creates a deleted programme bar', async ({ page }) => {
    const api = await openDetailedGrid(page);

    await page.getByRole('button', { name: 'Delete Lunch' }).first().click();
    await page.getByRole('button', { name: 'Delete block' }).click();
    await expect.poll(() => api.writes.filter((r) => r.method() === 'DELETE').length).toBe(1);
    // In the history once ANSWERED, with its toast: a press before then found none (CI, 2026-10).
    await expect(page.getByText('Deleted "Lunch"')).toBeVisible();

    await page.keyboard.press('Control+z');

    await expect
      .poll(
        () =>
          api.writes.filter(
            (r) => r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/programme/blocks'),
          ).length,
      )
      .toBe(1);
  });

  /** The ✕ of the Blocks view asks what the Detailed view asks; the bouts stay (ruling 1853). */
  test('the ✕ of a break in the Blocks view asks first', async ({ page }) => {
    const api = await openRunBlocks(page);

    await page.getByRole('button', { name: 'Delete Lunch' }).first().click();
    await expect(page.getByText('Every match keeps its piste and its time.')).toBeVisible();
    expect(api.writes).toEqual([]);

    await page.getByRole('button', { name: 'Delete block' }).click();
    await expect.poll(() => api.writes.map((r) => r.method())).toEqual(['DELETE']);
  });

  /**
   * Hard rule 8, the half that has to be current.
   *
   * The fixture's Denis fights M1 and referees M2, an hour apart, so the board
   * starts silent. Putting M1 alongside M2 makes him both fighter and referee
   * at the same minute — and the warning has to appear off the cards on screen,
   * not off a fresh answer from the server, because the server has not been
   * told yet. The read count is the assertion that carries that: if the row
   * only appeared after a re-read, this would still show the row and would be
   * proving the wrong thing.
   */
  test('a drag that overlaps a referee with their own fight warns without re-reading', async ({
    page,
  }) => {
    // The board re-reads this endpoint on its 30 s poll (ruling 1138). The page clock stops
    // after the board loads, so no poll lands mid-spec. A week after the fixture day, so the
    // board opens on its first day, as it does without a clock.
    const T0 = Date.parse('2026-06-13T08:00:00.000Z');
    await page.clock.install({ time: T0 });
    const api = await openDetailedGrid(page);
    // From the page's own clock, which ran from T0 while the board loaded: a target behind it
    // throws ("Cannot fast-forward to the past").
    const pageNow = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(pageNow + 1_000);
    const banner = page.getByText('Referee conflicts');
    await expect(banner).toBeHidden();
    // A DELTA, never an absolute. This spec runs against `next dev`, where
    // StrictMode mounts every effect twice, so the board legitimately asks for
    // this endpoint two times on load; the socket's catch-up asks again, at once.
    // Asserting "one read" reds on a healthy board; asserting "no further read"
    // is the claim that actually matters, counted once those reads have landed.
    const readsBefore = await settledReadCount(api, '/referee-match-assignments');

    // Same slot as M2, other piste: the two now run at the same minute, and
    // nothing is displaced so no second finding muddies the assertion.
    const slot = await slotOfCard(page, 'LSW-P1-M2', LICE_B);
    await dragCardToCell(page, 'LSW-P1-M1', LICE_A, slot);

    await expect(banner).toBeVisible();
    await expect(
      page.getByText(/Denis Referee — .*LSW-P1-M2.*fights at the same time \(.*LSW-P1-M1\)/),
    ).toBeVisible();
    // Derived, not fetched.
    expect(api.readCount('/referee-match-assignments')).toBe(readsBefore);
  });

  /**
   * The other half says how old it is. It is a re-read of pool crews, so it can
   * be minutes behind the cards — and a group that did not say so would let the
   * live half vouch for it.
   */
  test('the pool-crew group carries the time it was read', async ({ page }) => {
    const api = await openDetailedGrid(page);

    const slot = await slotOfCard(page, 'LSW-P1-M2', LICE_B);
    await dragCardToCell(page, 'LSW-P1-M1', LICE_A, slot);

    await expect(page.getByText('Pool crews, last read at 09:30')).toBeVisible();
    // 09:30 is the fixture's `asOf`, and the fixture event is Europe/Paris. The
    // string proves the EVENT clock only because the two agree here; the unit
    // test in referee-conflict-rows.test.ts is the one that runs a third zone.
    expect(api.readCount('/referee-crew-conflicts')).toBeGreaterThanOrEqual(1);
  });
});

/**
 * The whole-day running-late control.
 *
 * Separate describe because it needs a different board: a piste actually
 * behind, and the browser clock pinned to the fixture's day. See
 * `openRunningLateBoard`.
 */
test.describe('running late for a whole day', () => {
  test.use({ viewport: { width: 1680, height: 1600 } });

  /**
   * The board measures drift per piste and the control offers the worst one.
   * M1 was planned for 10:40 and went on at 11:00, so the day is twenty minutes
   * behind and the button says so before it is pressed.
   */
  test('offers the measured delay when a piste is running behind', async ({ page }) => {
    await openRunningLateBoard(page);

    await expect(page.getByTestId('running-late-open')).toContainText('20 min');
  });

  /**
   * The confirm step. It is not the one-click the piste headers carry, because
   * this write retimes the whole day and lands on no undo stack — so it says
   * what it will touch first. One bar (Lunch, 13:00) and two fights (M3, 11:00; M2, 12:00)
   * sit after the 11:00 cut; M1 is on a piste and does not move.
   */
  test('says what it will move before it moves anything', async ({ page }) => {
    const api = await openRunningLateBoard(page);

    await page.getByTestId('running-late-open').click();

    await expect(page.getByText('Bars to move: 1. Fights to move: 2.')).toBeVisible();
    await expect(page.getByText(/From 11:00 onwards/)).toBeVisible();
    // Nothing is written by opening the dialog.
    expect(api.delayWrites()).toEqual([]);
  });

  /**
   * The contract: ONE request, carrying the day, the cut and the delay. Bars
   * and fights move together on the server — which is the whole point of the
   * endpoint, and what the per-piste "+N" never did.
   */
  test('pushes the day back in one request carrying the day, the cut and the delay', async ({
    page,
  }) => {
    const api = await openRunningLateBoard(page);

    await page.getByTestId('running-late-open').click();
    await page.getByTestId('running-late-confirm').click();

    await expect.poll(() => api.delayWrites().length).toBe(1);
    expect(api.delayWrites()[0]).toEqual({
      dayIndex: 0,
      fromTime: RUNNING_LATE_CUT,
      deltaMinutes: 20,
    });
  });

  /**
   * The measured figure is a heuristic off one bout. The person in the hall
   * usually knows better, so the field is editable and what they type is what
   * is sent.
   */
  test('sends the corrected figure when the operator overrides it', async ({ page }) => {
    const api = await openRunningLateBoard(page);

    await page.getByTestId('running-late-open').click();
    await page.getByTestId('running-late-minutes').fill('35');
    await page.getByTestId('running-late-confirm').click();

    await expect.poll(() => api.delayWrites().length).toBe(1);
    expect(api.delayWrites()[0]?.['deltaMinutes']).toBe(35);
  });

  /**
   * A board with nothing started has no drift, so there is nothing to offer and
   * the control stays away. Guessing a delay would be worse than not having one.
   */
  test('offers nothing on a board where no piste has started', async ({ page }) => {
    await openDetailedGrid(page);

    await expect(page.getByTestId('running-late-open')).toHaveCount(0);
  });
});
