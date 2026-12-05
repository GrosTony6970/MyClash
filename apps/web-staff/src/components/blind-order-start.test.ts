// @vitest-environment jsdom
/**
 * What the blind entry starts (slice 5, Calls 9, 10, 27, 35; rulings 1253, 1257), through the
 * screen's two real hooks: the reveal's "Start" writes place 1 and ONE press, even with a second
 * Start tapped meanwhile; "Start without orders" queues nothing and opens today's "Who starts?",
 * whose Confirm queues the skip with the Start, and whose Cancel queues nothing; "Enter again" is
 * offered before the Start only.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { keepOrdersIn } from '../offline/kept-orders';
import { draftState } from '../offline/orders-draft';
import { ordersIn } from '../offline/orders-store';
import { queuePress } from '../offline/press-queue';
import { BLIND, BOUT_WORDS, KEPT_PAIR, LYON, PARIS, queueOf } from '../hooks/blind-orders.fixtures';
import {
  button,
  click,
  dialogs,
  draw,
  later,
  screen,
  settle,
  titleOf,
  unmount,
  until,
} from './blind-dialog.fixtures';

const START = { kind: 'start' } as const;
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT_WORDS, networkStatus: 'offline' });

async function tapStart(proceed: () => Promise<unknown> = pressStart): Promise<void> {
  await act(async () => screen.picker!.ask(START, proceed));
  await until(() => dialogs() > 0, 'a dialog opens');
}

/** Both captains confirm their Slot order: the reveal. */
async function enterBoth(): Promise<void> {
  await click('Confirm');
  await until(() => button('Next') !== null, 'the hidden step');
  await click('Next');
  await click('Confirm');
  await until(() => titleOf() === 'Declared orders', 'the reveal');
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear()]);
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

describe('the reveal’s Start', () => {
  it('place 1 of each team, then ONE press: a second Start while place 1 is written presses nothing', async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const presses = vi.fn(async () => {
      await held;
      return pressStart();
    });
    await draw(BLIND);
    await tapStart(presses);
    await enterBoth();
    await click('Start');
    // The Space key, or the clock's Start, while place 1 and the press are being written.
    await act(async () => {
      void screen.picker!.ask(START, presses);
    });
    await settle();
    release();
    await until(() => !screen.picker!.pressing && presses.mock.calls.length > 0, 'the press');
    await settle(100);
    expect(presses).toHaveBeenCalledTimes(1);
    expect(await queueOf()).toEqual([
      'orders pair',
      `lineup ${LYON} 1 1 slot-anna`,
      `lineup ${PARIS} 1 1 slot-xavier`,
      'press start',
    ]);
    expect(dialogs()).toBe(0);
  });
});

describe('a double tap, or a second Enter (T11 review M-1)', () => {
  /** A tap with no time gone on the page's clock (it stands still once `click` has moved it). */
  async function tapNow(name: string): Promise<void> {
    await act(async () => button(name)!.click());
    await settle();
  }

  it('each step’s main button ignores a tap for 500 ms after its step appears', async () => {
    await draw(BLIND);
    await tapStart();
    await click('Confirm');
    await until(() => button('Next') !== null, 'the hidden step');
    await tapNow('Next');
    expect(button('Next'), '"Next" at once: still hidden').not.toBeNull();
    later(499);
    await tapNow('Next');
    expect(button('Next'), '"Next" at 499 ms: still hidden').not.toBeNull();
    later(1);
    await tapNow('Next');
    await until(() => titleOf() === "Blue: Paris's order", 'blue’s entry');

    await tapNow('Confirm');
    expect(titleOf(), 'Confirm at once: blue’s entry stays').toBe("Blue: Paris's order");
    expect(await queueOf()).toEqual([]);
    later(500);
    await tapNow('Confirm');
    await until(() => titleOf() === 'Declared orders', 'the reveal');

    await tapNow('Start');
    expect(dialogs(), 'Start at once: the reveal stays').toBe(1);
    expect(await queueOf()).toEqual(['orders pair']);
    later(500);
    await tapNow('Start');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is written');
    await settle(100);
    expect(await queueOf()).toContain('press start');
  });

  // FW1 M3: "Enter again" sits where red's first step draws "Start without orders".
  it('a double tap on "Enter again" does not land on "Start without orders"', async () => {
    await draw(BLIND);
    await tapStart();
    await enterBoth();
    await click('Enter again');
    await until(() => titleOf() === "Red: Lyon's order", 'red’s entry');
    await tapNow('Start without orders');
    expect(titleOf(), 'at once: red’s entry stays').toBe("Red: Lyon's order");
    expect(await draftState('m1')).toEqual({ state: 'replacing', teamId: null });
    later(500);
    await tapNow('Start without orders');
    await until(() => titleOf() === 'Who starts?', '"Who starts?"');
  });

  // FW1 M4: the time of day can go back (a clock correction); the page's clock never does.
  it('the tablet’s clock set back an hour while a step is up: its tap still counts at 500 ms', async () => {
    await draw(BLIND);
    await tapStart();
    await click('Confirm');
    await until(() => button('Next') !== null, 'the hidden step');
    vi.setSystemTime(Date.now() - 3_600_000);
    later(500);
    await tapNow('Next');
    // The hidden step already names blue's team: blue's entry is told by its Confirm.
    await until(() => button('Confirm') !== null, 'blue’s entry');
  });

  // FW1 M4: a held Enter repeats past 500 ms; only its first press is a tap.
  it('a held Enter’s repeats are no tap: only its first press acts', async () => {
    await draw(BLIND);
    await tapStart();
    await click('Confirm');
    await until(() => button('Next') !== null, 'the hidden step');
    later(500);
    const enter = (repeat: boolean) =>
      new KeyboardEvent('keydown', { key: 'Enter', repeat, bubbles: true, cancelable: true });
    expect(button('Next')!.dispatchEvent(enter(true)), 'a repeat is cancelled').toBe(false);
    expect(button('Next')!.dispatchEvent(enter(false)), 'a first press goes').toBe(true);
  });
});

describe('"Start without orders"', () => {
  it('queues nothing, then "Who starts?"; its Confirm queues the skip with the Start', async () => {
    await draw(BLIND);
    await tapStart();
    await click('Start without orders');
    await until(() => titleOf() === 'Who starts?', '"Who starts?"');
    expect(dialogs(), 'the blind entry closed, and did not open again').toBe(1);
    expect(await queueOf()).toEqual([]);
    expect(await draftState('m1')).toEqual({ state: 'skipping', teamId: null });

    await click('Confirm');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is written');
    expect(await queueOf()).toEqual([
      `lineup ${LYON} 1 1 slot-anna`,
      `lineup ${PARIS} 1 1 slot-xavier`,
      'orders skip',
      'press start',
    ]);
  });

  it('"Who starts?" closed: nothing is queued', async () => {
    await draw(BLIND);
    await tapStart();
    await click('Start without orders');
    await until(() => titleOf() === 'Who starts?', '"Who starts?"');
    await click('Cancel');
    expect(dialogs()).toBe(0);
    expect(await queueOf()).toEqual([]);
  });
});

describe('"Enter again"', () => {
  it('is offered on the pair before the Start, and gone once a Start is queued', async () => {
    await keepOrdersIn('m1', KEPT_PAIR, 1_000);
    await draw(BLIND);
    await click('Orders');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
    expect(button('Enter again')).not.toBeNull();
    expect(button('Start'), 'opened by the button: no Start').toBeNull();
    await click('Close');

    await pressStart();
    await click('Orders');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
    expect(button('Enter again')).toBeNull();
  });

  it('sets the pair aside and opens red’s entry', async () => {
    await keepOrdersIn('m1', KEPT_PAIR, 1_000);
    await draw(BLIND);
    await click('Orders');
    await until(() => button('Enter again') !== null, 'the reveal');
    await click('Enter again');
    await until(() => titleOf() === "Red: Lyon's order", 'red’s entry');
    expect(await ordersIn('m1', [LYON, PARIS])).toBeNull();
    expect(await draftState('m1')).toEqual({ state: 'replacing', teamId: null });
  });
});
