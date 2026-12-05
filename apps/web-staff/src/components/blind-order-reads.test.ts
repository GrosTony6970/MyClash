// @vitest-environment jsdom
/**
 * When the blind entry reads the tablet on its own (T11 review M-5), through the screen's two real
 * hooks. A bout of Fighters is never read: no pair can exist there. A read the screen made on its
 * own (the first draw, a new read of the bout) that fails tells nothing on the screen, and its
 * console line names the bout only: nobody tapped. A tap's failure still says "Not saved"
 * (`blind-order-dialog.test.ts`).
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from './MatchView';
import { db } from '../offline/db';
import { keepOrdersIn } from '../offline/kept-orders';
import { ordersDraftKey } from '../offline/orders-draft';
import { BLIND, KEPT_PAIR } from '../hooks/blind-orders.fixtures';
import {
  button,
  click,
  dialogs,
  draw,
  screen,
  setError,
  settle,
  titleOf,
  unmount,
  until,
} from './blind-dialog.fixtures';

const FIGHTERS: MatchInfo = {
  ...BLIND,
  redTeamId: null,
  blueTeamId: null,
  redTeam: null,
  blueTeam: null,
  redRegistrationId: 'red-1',
  blueRegistrationId: 'blue-1',
};

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear()]);
  setError.mockClear();
});
afterEach(async () => {
  await unmount();
  vi.restoreAllMocks();
});

describe('the blind entry’s own reads', () => {
  it('a bout of Fighters: the tablet is not read, at the first draw nor at a new read', async () => {
    const reads = vi.spyOn(db, 'transaction');
    await draw(FIGHTERS);
    await draw({ ...FIGHTERS });
    expect(reads).not.toHaveBeenCalled();
  });

  it('a side cleared while the first Order is hidden: the draft goes, and the entry starts at red', async () => {
    await draw(BLIND);
    await act(async () => screen.picker!.ask({ kind: 'start' }, () => undefined));
    await until(() => dialogs() > 0, 'red’s entry');
    await click('Confirm');
    await until(() => button('Next') !== null, 'the hidden step');
    await draw({ ...BLIND, redTeamId: null, redTeam: null, redFighterName: undefined });
    await until(() => dialogs() === 0, 'the entry closes: one team is left');
    expect(await db.reads.get(ordersDraftKey('m1')), 'the hidden Order').toBeUndefined();
    // Lyon is put back: its Order is entered again, from red's first step.
    await draw({ ...BLIND });
    await act(async () => screen.picker!.ask({ kind: 'start' }, () => undefined));
    await until(() => dialogs() > 0, 'a dialog opens');
    expect(titleOf()).toBe("Red: Lyon's order");
  });

  // Fix-wave 1 M5: one read clears both sides of a bout whose pair is kept.
  it('both sides cleared at once: the reveal closes, and the "Orders" button goes', async () => {
    await keepOrdersIn('m1', KEPT_PAIR, 1_000);
    await draw(BLIND);
    await click('Orders');
    await until(() => titleOf() === 'Declared orders', 'the reveal');
    await draw({
      ...BLIND,
      redTeamId: null,
      blueTeamId: null,
      redTeam: null,
      blueTeam: null,
      redFighterName: undefined,
      blueFighterName: undefined,
    });
    await until(() => dialogs() === 0, 'the reveal closes');
    expect(button('Orders')).toBeNull();
    expect(button('Enter the orders')).toBeNull();
  });

  it('a read of its own that fails: nothing on the screen, the line names the bout only', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await draw(BLIND);
    vi.spyOn(db, 'transaction').mockRejectedValueOnce(new Error('the store is closed'));
    await draw({ ...BLIND });
    await settle(100);
    expect(setError).not.toHaveBeenCalled();
    expect(dialogs()).toBe(0);
    const lines = logged.mock.calls.map((call) => String(call[0]));
    expect(lines).toEqual(['[orders] the orders of bout m1 could not be read on the tablet']);
  });
});
