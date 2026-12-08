// @vitest-environment jsdom
/**
 * "Who fights?" drawn (slice 6, rulings 1242, 1243, 1308; correction 6), through the screen's two
 * real hooks in a DOM, in English: its title, a member who fought marked and never chosen (by a
 * tap, an arrow key or Enter), and the blind entry's reveal, whose "Start" and "Start without
 * orders" ask "Who fights?" on a duel bout, never put place 1 on in silence.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AskOccasion } from '../hooks/fighter-picker-taps';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { keepOrdersIn } from '../offline/kept-orders';
import { markSkip } from '../offline/orders-draft';
import { queuePress, queueRoundPress } from '../offline/press-queue';
import { BLIND, BOUT_WORDS, KEPT_PAIR } from '../hooks/blind-orders.fixtures';
import { lineupRow } from '../hooks/who-starts.fixtures';
import {
  button,
  click,
  dialog,
  dialogs,
  draw,
  screen,
  settle,
  titleOf,
  unmount,
  until,
} from './blind-dialog.fixtures';

const DUEL_1 = { kind: 'duel', duel: 1, rounds: 3 } as const;
const DUEL_2 = { kind: 'duel', duel: 2, rounds: 3 } as const;
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT_WORDS, networkStatus: 'offline' });
const pressDuel2 = () =>
  queueRoundPress({ matchId: 'm1', action: 'advance', round: 2, bout: BOUT_WORDS });

async function tap(occasion: AskOccasion, proceed: () => Promise<unknown>): Promise<void> {
  await act(async () => screen.picker!.ask(occasion, proceed));
  await until(() => dialogs() > 0, 'a dialog opens');
}

/** Lyon's entries, in the list's order. */
const lyonEntries = () => [
  ...(dialog()?.querySelectorAll<HTMLButtonElement>('[data-corner="red"] [role="radio"]') ?? []),
];
const entry = (name: string) => lyonEntries().find((one) => one.textContent?.includes(name))!;
const checked = () => lyonEntries().filter((one) => one.getAttribute('aria-checked') === 'true');

/** The bout's queue, in order, with each line-up row's duel. */
async function queue(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) => {
    if (row.kind === 'orders') return 'orders';
    if (row.kind !== 'lineup') return `${row.kind} ${row.pressAction ?? row.roundAction}`;
    const { teamId, position, teamSlotId, duel } = row.lineup!;
    return `lineup ${teamId} ${position} ${teamSlotId} duel ${duel ?? '-'}`;
  });
}

/** Duel 1 fought: Anna against Xavier. */
async function duelOneFought(): Promise<void> {
  await keepList('m1', 'lineups', [
    lineupRow({ duel: 1 }),
    lineupRow({
      id: 'lu-2',
      teamId: 'team-paris',
      teamSlotId: 'slot-xavier',
      name: 'Xavier',
      duel: 1,
    }),
  ]);
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear(), db.synced.clear()]);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(async () => {
  await unmount();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('"Who fights?"', () => {
  it('is titled by the duel and its count, or as the extra duel', async () => {
    await draw({ ...BLIND, status: 'paused' });
    await tap(DUEL_2, pressDuel2);
    expect(titleOf()).toBe('Who fights? Duel 2 of 3');
    await click('Cancel');

    await tap({ kind: 'duel', duel: 4, rounds: 3 }, pressDuel2);
    expect(titleOf()).toBe('Who fights the extra duel?');
    // Nothing is chosen in the extra duel: the waiting line is the duel's own.
    expect(dialog()?.querySelector('[role="status"]')?.textContent).toBe(
      'Pick who fights for each team.',
    );
  });

  it('marks a member who fought, with the duel she fought', async () => {
    await duelOneFought();
    await draw({ ...BLIND, status: 'paused' });
    await tap(DUEL_2, pressDuel2);

    expect(entry('Anna').textContent).toContain('fought duel 1');
    expect(entry('Anna').getAttribute('aria-disabled')).toBe('true');
    expect(entry('Ben').textContent).not.toContain('fought');
    expect(checked().map((one) => one.textContent)).toEqual([expect.stringContaining('Ben')]);
  });

  it('a member who fought is never chosen: not by a tap, an arrow key or Enter', async () => {
    await duelOneFought();
    await draw({ ...BLIND, status: 'paused' });
    await tap(DUEL_2, pressDuel2);

    await act(async () => entry('Anna').click());
    expect(checked().map((one) => one.textContent)).toEqual([expect.stringContaining('Ben')]);

    // From Ben, up passes over Anna to the last entry, Dan.
    entry('Ben').focus();
    const up = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
    await act(async () => entry('Ben').dispatchEvent(up));
    expect(checked().map((one) => one.textContent)).toEqual([expect.stringContaining('Dan')]);
    expect(document.activeElement?.textContent).toContain('Dan');

    // Enter on a button is its click: on Anna it chooses nothing.
    entry('Anna').focus();
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => {
      entry('Anna').dispatchEvent(enter);
      entry('Anna').click();
    });
    expect(checked().map((one) => one.textContent)).toEqual([expect.stringContaining('Dan')]);
  });
});

describe('"Duel lost: no Fighter" and "Nobody for either team" (B4; Q2, call 31)', () => {
  const EXTRA = { kind: 'duel', duel: 4, rounds: 3 } as const;
  const noFighter = (corner: 'red' | 'blue') =>
    dialog()?.querySelector<HTMLButtonElement>(
      `[data-testid="no-fighter"][data-corner="${corner}"]`,
    );
  const confirm = () =>
    dialog()?.querySelector<HTMLButtonElement>('[data-testid="who-starts-confirm"]');
  const nobody = () => button('Nobody for either team: drawn duel');

  it('answers a side: Confirm goes live once the other side has a pick', async () => {
    await draw({ ...BLIND, status: 'paused' });
    await tap(EXTRA, pressDuel2);
    // The extra duel opens with nothing chosen.
    expect(confirm()?.disabled).toBe(true);

    await act(async () => noFighter('red')!.click());
    expect(noFighter('red')?.getAttribute('aria-pressed')).toBe('true');
    expect(checked()).toEqual([]);
    expect(confirm()?.disabled).toBe(true);

    const xavier = [
      ...(dialog()?.querySelectorAll<HTMLButtonElement>('[data-corner="blue"] [role="radio"]') ??
        []),
    ].find((one) => one.textContent?.includes('Xavier'))!;
    await act(async () => xavier.click());
    expect(confirm()?.disabled).toBe(false);
  });

  it('"Nobody for either team" in a regular duel answers both', async () => {
    await draw({ ...BLIND, status: 'paused' });
    await tap(DUEL_2, pressDuel2);

    await act(async () => nobody()!.click());

    expect(noFighter('red')?.getAttribute('aria-pressed')).toBe('true');
    expect(noFighter('blue')?.getAttribute('aria-pressed')).toBe('true');
    expect(confirm()?.disabled).toBe(false);
  });

  it('a bracket’s extra duel whose chain holds no draw: no "Nobody", and one side only', async () => {
    await draw({ ...BLIND, status: 'paused' });
    await tap(EXTRA, pressDuel2);

    expect(nobody()).toBeNull();
    await act(async () => noFighter('red')!.click());
    expect(noFighter('blue')?.disabled).toBe(true);
  });

  it('an extra duel whose chain holds a draw offers "Nobody"', async () => {
    await draw({ ...BLIND, status: 'paused' });
    await tap({ ...EXTRA, levelEnd: true }, pressDuel2);

    expect(nobody()).not.toBeNull();
  });

  it('is not offered outside a duel', async () => {
    await draw({ ...BLIND, status: 'paused' });
    await tap({ kind: 'round', round: 2 }, pressDuel2);

    expect(dialog()?.querySelector('[data-testid="no-fighter"]')).toBeNull();
    expect(nobody()).toBeNull();
  });
});

describe('"Wrong Fighter" (B3, ruling 1309)', () => {
  it('asks Lyon alone, titled with the duel, says who is listed, and lists who has not fought', async () => {
    // Anna fought duel 1; Ben was confirmed for duel 2.
    await keepList('m1', 'lineups', [
      lineupRow({ duel: 1 }),
      lineupRow({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: 2 }),
    ]);
    await draw({ ...BLIND, status: 'paused' });
    const plan = { rounds: 3, fightAll: true, extra: false, duels: true };

    await act(async () => screen.picker!.askChange('red', { plan, round: 2 }));
    await until(() => dialogs() > 0, 'a dialog opens');

    expect(titleOf()).toBe('Wrong Fighter · Lyon · duel 2');
    expect(dialog()?.textContent).toContain('Only a member who has not fought.');
    expect(lyonEntries().map((one) => one.textContent)).toEqual([
      expect.stringContaining('Chloé'),
      expect.stringContaining('Dan'),
    ]);
    expect(dialog()?.querySelectorAll('[data-corner="blue"]')).toHaveLength(0);
    expect(checked()).toEqual([]);
  });

  it('in the extra duel, says "extra duel" as "Who fights?" does', async () => {
    // Ben fought duel 2; Anna is on in the extra duel. Any member may fight it (ruling 1308).
    await keepList('m1', 'lineups', [
      lineupRow({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: 2 }),
      lineupRow({ id: 'lu-4', turn: 4, duel: 4 }),
    ]);
    await draw({ ...BLIND, status: 'paused' });
    const plan = { rounds: 3, fightAll: true, extra: true, duels: true };

    await act(async () => screen.picker!.askChange('red', { plan, round: 4 }));
    await until(() => dialogs() > 0, 'a dialog opens');

    expect(titleOf()).toBe('Wrong Fighter · Lyon · extra duel');
    // The list holds Ben, who fought: the line says what the list is, never "has not fought".
    expect(lyonEntries().map((one) => one.textContent)).toContainEqual(
      expect.stringContaining('Ben'),
    );
    expect(dialog()?.textContent).toContain('Any member may fight the extra duel.');
    expect(dialog()?.textContent).not.toContain('Only a member who has not fought.');
  });
});

describe('the blind entry at duel 1 (correction 6)', () => {
  async function enterBoth(): Promise<void> {
    await click('Confirm');
    await until(() => button('Next') !== null, 'the hidden step');
    await click('Next');
    await click('Confirm');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
  }

  it('the reveal’s "Start" asks "Who fights?" on place 1; Confirm writes duel 1, then the Start', async () => {
    await draw(BLIND);
    await tap(DUEL_1, pressStart);
    await enterBoth();
    await click('Start');
    await until(() => titleOf() === 'Who fights? Duel 1 of 3', '"Who fights?"');
    expect(await queue()).toEqual(['orders']);
    expect(checked().map((one) => one.textContent)).toEqual([expect.stringContaining('Anna')]);

    await click('Confirm');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is written');
    expect(await queue()).toEqual([
      'orders',
      'lineup team-lyon 1 slot-anna duel 1',
      'lineup team-paris 1 slot-xavier duel 1',
      'press start',
    ]);
  });

  it('a pair clears "Start without orders" (Call 9): Confirm queues no skip', async () => {
    // "Start without orders" was tapped, then Cancel; another tablet's pair reached this one.
    await markSkip('m1');
    await keepOrdersIn('m1', KEPT_PAIR, Date.now());
    await draw(BLIND);
    await tap(DUEL_1, pressStart);
    await click('Confirm');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is written');

    expect(await queue()).toEqual([
      'lineup team-lyon 3 slot-chloe duel 1',
      'lineup team-paris 3 slot-zoe duel 1',
      'press start',
    ]);
  });

  it('"Start without orders" asks "Who fights?", never "Who starts?"', async () => {
    await draw(BLIND);
    await tap(DUEL_1, pressStart);
    await click('Start without orders');
    await until(() => titleOf() === 'Who fights? Duel 1 of 3', '"Who fights?"');
    await settle();
    expect(dialogs()).toBe(1);
  });
});
