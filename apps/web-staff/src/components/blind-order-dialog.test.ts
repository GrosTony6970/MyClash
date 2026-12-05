// @vitest-environment jsdom
/**
 * The blind entry on the bout's screen (slice 5, Calls 14-16, 25; rulings 1254, 1255), drawn
 * through the screen's two real hooks (`blind-dialog.fixtures.ts`): the Start opens red's entry,
 * Confirm hides it, the other captain enters theirs, both are shown. Between the two entries the
 * dialog's markup, every attribute included, holds no name and no Slot row of the first Order:
 * on the hidden step, on the second step, and after a reload. All of it with no network.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from './MatchView';
import { db } from '../offline/db';
import { keepOrdersIn } from '../offline/kept-orders';
import { draftState, keepFirstOrder, ordersDraftKey } from '../offline/orders-draft';
import { ordersIn } from '../offline/orders-store';
import { queuePress } from '../offline/press-queue';
import {
  BLIND,
  BOUT_WORDS,
  KEPT_PAIR,
  LYON,
  LYON_WORDS,
  PARIS,
  queueOf,
} from '../hooks/blind-orders.fixtures';
import {
  button,
  click,
  dialog,
  dialogs,
  draw,
  engine,
  entryLines,
  leaksIn,
  pickAt,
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
const HIDDEN = "The first order is entered. Give the tablet to Paris's captain.";
let logged: ReturnType<typeof vi.spyOn>;

/** The `role` of each list of the dialog. */
const listRoles = () =>
  [...(dialog()?.querySelectorAll('ol') ?? [])].map((list) => list.getAttribute('role'));

/** The Start tapped, as the clock button does. */
async function tapStart(): Promise<void> {
  await act(async () => screen.picker!.ask(START, pressStart));
  await until(() => dialogs() > 0, 'a dialog opens');
}

/** Lyon's captain: Chloé first, then Anna, then Dan as number 2. Confirm. */
async function enterLyon(): Promise<void> {
  await click('Move Chloé up');
  await click('Move Chloé up');
  await pickAt(2, 'slot-dan');
  await click('Confirm');
  await until(() => dialog()?.textContent?.includes(HIDDEN) === true, 'the hidden step');
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear()]);
  setError.mockClear();
  engine.sendBehind.mockClear();
  logged = vi.spyOn(console, 'error');
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(async () => {
  await unmount();
  // Call 22: a console line of the pad names the bout, never a team, a name or a row.
  for (const call of logged.mock.calls) {
    for (const word of [...LYON_WORDS, 'Lyon', LYON, PARIS]) {
      expect(String(call[0])).not.toContain(word);
    }
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the entry', () => {
  it('the Start opens red’s entry in the Slot order, and nothing else is asked or queued', async () => {
    await draw(BLIND);
    await tapStart();
    expect(titleOf()).toBe("Red: Lyon's order");
    expect(dialogs()).toBe(1);
    expect(entryLines()).toEqual(['1 Anna', '2 Ben', '3 Chloé']);
    // Closing review 3, M-2: WebKit drops the role of a list styled with no markers.
    expect(listRoles()).toEqual(['list']);
    expect(await queueOf()).toEqual([]);
  });

  it('the buttons order the list, the focus stays on the line that moves, a Reserve is on one line at most', async () => {
    await draw(BLIND);
    await tapStart();
    const up = button('Move Chloé up')!;
    up.focus();
    await click('Move Chloé up');
    expect(document.activeElement, 'the moved line keeps the focus').toBe(up);
    await click('Move Chloé up');
    expect(entryLines()).toEqual(['3 Chloé', '1 Anna', '2 Ben']);
    expect(button('Move Chloé up')!.getAttribute('aria-disabled')).toBe('true');
    await pickAt(2, 'slot-dan');
    expect(entryLines()).toEqual(['3 Chloé', '1 Anna', '2 Dan']);
    const offered = (number: number) =>
      [...dialog()!.querySelectorAll<HTMLSelectElement>('select')].find((select) =>
        select.getAttribute('aria-label')?.endsWith(` ${number}`),
      )!.textContent;
    expect(offered(1), 'Dan is on number 2 only').not.toContain('Dan');
    expect(offered(2)).toContain('Ben');
  });

  it('Confirm hides the first Order: none of it in the dialog, hidden step, second step, reload', async () => {
    await draw(BLIND);
    await tapStart();
    await enterLyon();
    expect(titleOf()).toBe("Blue: Paris's order");
    expect(leaksIn(LYON_WORDS), 'the hidden step').toEqual([]);
    expect(await db.outbox.count(), 'nothing of it is queued').toBe(0);
    expect(await draftState('m1')).toEqual({ state: 'hidden', teamId: LYON });

    await click('Next');
    expect(entryLines()).toEqual(['1 Xavier', '2 Yann', '3 Zoé']);
    expect(leaksIn(LYON_WORDS), 'the second step').toEqual([]);

    await unmount();
    await draw(BLIND);
    await tapStart();
    expect(dialog()?.textContent, 'a reload opens at the hidden step (1254)').toContain(HIDDEN);
    expect(leaksIn(LYON_WORDS), 'after the reload').toEqual([]);
    await click('Next');
    expect(leaksIn(LYON_WORDS), 'the second step after the reload').toEqual([]);
  });

  it('the second step lists the team not entered first, after a colour swap too', async () => {
    await draw(BLIND);
    await tapStart();
    await enterLyon();
    await unmount();
    const swapped: MatchInfo = {
      ...BLIND,
      redTeamId: PARIS,
      blueTeamId: LYON,
      redTeam: BLIND.blueTeam,
      blueTeam: BLIND.redTeam,
      redFighterName: 'Paris',
      blueFighterName: 'Lyon',
    };
    await draw(swapped);
    await tapStart();
    expect(dialog()?.textContent).toContain(HIDDEN);
    await click('Next');
    expect(titleOf()).toBe("Red: Paris's order");
    expect(entryLines()).toEqual(['1 Xavier', '2 Yann', '3 Zoé']);
  });

  it('the reveal shows both Orders, from the one pair queued, and the queue is sent', async () => {
    await draw(BLIND);
    await tapStart();
    await enterLyon();
    await click('Next');
    await click('Move Zoé up');
    await click('Move Zoé up');
    await click('Confirm');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
    const lists = [...dialog()!.querySelectorAll('section')].map((list) =>
      [...list.querySelectorAll('li')].map((line) => line.textContent),
    );
    expect(lists).toEqual([
      ['ChloéNumber 3', 'AnnaNumber 1', 'DanNumber 2'],
      ['ZoéNumber 3', 'XavierNumber 1', 'YannNumber 2'],
    ]);
    expect(listRoles(), 'each team’s list stays a list').toEqual(['list', 'list']);
    expect(await queueOf()).toEqual(['orders pair']);
    expect(engine.sendBehind).toHaveBeenCalledTimes(1);
    expect((await ordersIn('m1', [LYON, PARIS]))?.teams[0]?.places[0]?.name).toBe('Chloé');
  });
});

describe('a pair, or a draft, the bout no longer has', () => {
  it('a pair the server holds read while an Order is entered: closed with its words, the draft gone', async () => {
    await draw(BLIND);
    await tapStart();
    await enterLyon();
    await keepOrdersIn('m1', KEPT_PAIR, Date.now());
    await draw({ ...BLIND });
    await until(() => dialogs() === 0, 'the entry closes');
    expect(setError).toHaveBeenLastCalledWith(
      'These orders were already entered. The tablet now shows them.',
    );
    expect(await db.reads.get(ordersDraftKey('m1'))).toBeUndefined();
  });

  // Closing review 2, M-1: a step's own read after its Confirm does what a later read does.
  it('a pair kept while red’s entry is open: its Confirm’s own read closes with the words, the draft gone', async () => {
    await draw(BLIND);
    await tapStart();
    // Another tablet's pair reaches this one; no read of the bout follows before the Confirm.
    await keepOrdersIn('m1', KEPT_PAIR, Date.now());
    await click('Confirm');
    await until(() => dialogs() === 0, 'the entry closes');
    expect(setError).toHaveBeenLastCalledWith(
      'These orders were already entered. The tablet now shows them.',
    );
    expect(await db.reads.get(ordersDraftKey('m1')), 'Lyon’s Order goes unread').toBeUndefined();
  });

  // Closing fix-wave review, Minor 3: blue's Confirm reads as the reveal of the pair it queued.
  it('a pair kept while blue’s entry is open: its Confirm’s reveal shows the kept pair, with the words', async () => {
    await draw(BLIND);
    await tapStart();
    await enterLyon();
    await click('Next');
    // Another tablet's pair reaches this one; no read of the bout follows before the Confirm.
    await keepOrdersIn('m1', KEPT_PAIR, Date.now());
    await click('Confirm');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
    const lists = [...dialog()!.querySelectorAll('section')].map((list) =>
      [...list.querySelectorAll('li')].map((line) => line.textContent),
    );
    expect(lists, 'the kept pair, not the one just queued').toEqual([
      ['ChloéNumber 3', 'AnnaNumber 1', 'DanNumber 2'],
      ['ZoéNumber 3', 'XavierNumber 1', 'YannNumber 2'],
    ]);
    expect(setError).toHaveBeenLastCalledWith(
      'These orders were already entered. The tablet now shows them.',
    );
    expect(await queueOf(), 'the pair just queued stays in the queue (1255)').toEqual([
      'orders pair',
    ]);
  });

  it('a draft of a team that left the bout (a re-fill) goes, and the entry starts at red', async () => {
    await keepFirstOrder('m1', {
      teamId: PARIS,
      teamName: 'Paris',
      places: [{ position: 1, teamSlotId: 'slot-xavier', name: 'Xavier' }],
    });
    const refilled: MatchInfo = { ...BLIND, blueTeamId: 'team-nice', blueFighterName: 'Nice' };
    await draw(refilled);
    await tapStart();
    expect(titleOf()).toBe("Red: Lyon's order");
    expect(await db.reads.get(ordersDraftKey('m1'))).toBeUndefined();
  });

  it('a re-fill while the first Order is hidden: back to red’s entry, then the Start is the new team’s', async () => {
    await draw(BLIND);
    await tapStart();
    await enterLyon();
    const nice: MatchInfo = {
      ...BLIND,
      redTeamId: 'team-nice',
      redFighterName: 'Nice',
      redTeam: {
        size: 3,
        members: [
          { teamSlotId: 'slot-nora', position: 1, name: 'Nora' },
          { teamSlotId: 'slot-noe', position: 2, name: 'Noé' },
          { teamSlotId: 'slot-nils', position: 3, name: 'Nils' },
        ],
      },
    };
    await draw(nice);
    await until(() => entryLines().length === 3, 'an entry again');
    expect(titleOf()).toBe("Red: Nice's order");
    expect(entryLines()).toEqual(['1 Nora', '2 Noé', '3 Nils']);
    expect(await db.reads.get(ordersDraftKey('m1'))).toBeUndefined();

    await click('Confirm');
    await until(() => button('Next') !== null, 'the hidden step');
    await click('Next');
    await click('Confirm');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
    await click('Start');
    await until(() => !screen.picker!.pressing && dialogs() === 0, 'the Start is written');
    await settle(100);
    expect(await queueOf()).toEqual([
      'orders pair',
      'lineup team-nice 1 1 slot-nora',
      `lineup ${PARIS} 1 1 slot-xavier`,
      'press start',
    ]);
  });

  it('a write the store refuses: "not saved", and the line names the bout only', async () => {
    await draw(BLIND);
    await tapStart();
    vi.spyOn(db.reads, 'put').mockRejectedValueOnce(new Error('the store is full'));
    await click('Confirm');
    await until(() => setError.mock.calls.length > 0, 'the alert');
    expect(setError).toHaveBeenLastCalledWith('Not saved on this tablet. Tap it again.');
    expect(String(logged.mock.calls.at(-1)?.[0])).toContain('bout m1');
    expect(titleOf(), 'the entry stays up').toBe("Red: Lyon's order");
  });
});
