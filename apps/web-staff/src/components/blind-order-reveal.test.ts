// @vitest-environment jsdom
/**
 * The reveal follows the pair this tablet follows (T11 review I-1; ruling 1255), through the
 * screen's two real hooks. Tablet A confirms its pair QA (each team in its Slot order) while
 * tablet B's pair QB (Chloé, Anna, Dan; Zoé, Xavier, Yann) is already on the server. The send
 * ends: the server refuses QA, and the tablet keeps QB. A later read of the bout shows QB on the
 * reveal, with words; with no read at all, the reveal's "Start" still puts on QB's place 1,
 * because it reads the pair at the tap. A pair the server refused for another reason leaves no
 * pair: the reveal closes.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { keepOrdersIn } from '../offline/kept-orders';
import { quarantine } from '../offline/outbox';
import { queuePress } from '../offline/press-queue';
import { BLIND, BOUT_WORDS, KEPT_PAIR, LYON, PARIS, queueOf } from '../hooks/blind-orders.fixtures';
import {
  button,
  click,
  dialog,
  dialogs,
  draw,
  screen,
  setError,
  settle,
  titleOf,
  unmount,
  until,
} from './blind-dialog.fixtures';

const START = { kind: 'start' } as const;
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT_WORDS, networkStatus: 'offline' });

/** The Start, then both captains confirm their Slot order: the reveal of QA. */
async function revealQa(): Promise<void> {
  await draw(BLIND);
  await act(async () => screen.picker!.ask(START, pressStart));
  await until(() => dialogs() > 0, 'a dialog opens');
  await click('Confirm');
  await until(() => button('Next') !== null, 'the hidden step');
  await click('Next');
  await click('Confirm');
  await until(() => titleOf() === 'Declared orders', 'the reveal');
}

/** The send of QA ends: refused with `code`, held in Review; QB kept when the server holds it. */
async function refuseQa(code: string, keptQb: boolean): Promise<void> {
  const qa = (await db.outbox.toArray()).find((row) => row.kind === 'orders');
  await quarantine(qa!.id!, 'refused', code);
  if (keptQb) await keepOrdersIn('m1', KEPT_PAIR, Date.now());
}

/** The reveal's two lists, each line's words. */
const revealed = () =>
  [...(dialog()?.querySelectorAll('section') ?? [])].map((list) =>
    [...list.querySelectorAll('li')].map((line) => line.textContent),
  );

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear()]);
  setError.mockClear();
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

describe('the reveal after the send of its pair', () => {
  it('a read brings the server’s pair (1255): the reveal shows it, with words', async () => {
    await revealQa();
    expect(revealed()[0]).toEqual(['AnnaNumber 1', 'BenNumber 2', 'ChloéNumber 3']);
    await refuseQa('orders_already_declared', true);
    await draw({ ...BLIND });
    await until(() => revealed()[0]?.[0] === 'ChloéNumber 3', 'the reveal shows QB');
    expect(revealed()).toEqual([
      ['ChloéNumber 3', 'AnnaNumber 1', 'DanNumber 2'],
      ['ZoéNumber 3', 'XavierNumber 1', 'YannNumber 2'],
    ]);
    expect(setError).toHaveBeenLastCalledWith(
      'These orders were already entered. The tablet now shows them.',
    );
  });

  it('the reveal’s Start puts on place 1 of the pair the tablet follows at the tap', async () => {
    await revealQa();
    await refuseQa('orders_already_declared', true);
    // No read of the bout yet: the reveal still shows QA.
    await click('Start');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is written');
    await settle(100);
    expect(await queueOf()).toEqual([
      `lineup ${LYON} 1 3 slot-chloe`,
      `lineup ${PARIS} 1 3 slot-zoe`,
      'press start',
    ]);
  });

  // FW1 M1 and closing review 2, M-5: a Start that finds no pair says what a store refusal says.
  it('the reveal’s Start finds no pair at the tap: nothing is queued, and the words say tap again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await revealQa();
    await refuseQa('orders_incomplete', false);
    // No read of the bout yet: the reveal still shows QA.
    await click('Start');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is answered');
    expect(setError).toHaveBeenLastCalledWith('Not saved on this tablet. Tap it again.');
    expect(await queueOf()).toEqual([]);
  });

  it('a pair refused with no pair on the server: the reveal closes, nothing is queued', async () => {
    await revealQa();
    await refuseQa('orders_incomplete', false);
    await draw({ ...BLIND });
    await until(() => dialogs() === 0, 'the reveal closes');
    expect(await queueOf()).toEqual([]);
  });
});
