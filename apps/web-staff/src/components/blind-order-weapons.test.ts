// @vitest-environment jsdom
/**
 * The weapon label in the blind Order dialog (slice 7c, Call 75; ruling 1334), through the
 * screen's two real hooks, with no network: each line "Number N" of Lyon's entry shows number N's
 * label, and the label follows the number when the captain moves a line, never the place. The
 * reveal shows the same. A bout with no list draws no label, and its sides are today's.
 *
 * Lyon: Anna 1, Ben 2, Chloé 3, Dan a Reserve. The list: 1 Longsword, 2 Rapier, 3 Sabre.
 */
import 'fake-indexeddb/auto';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from './MatchView';
import { db } from '../offline/db';
import { queuePress } from '../offline/press-queue';
import { BLIND, BOUT_WORDS, LYON, PARIS } from '../hooks/blind-orders.fixtures';
import { blindSides, entryOf, type EntryPlace } from '../hooks/blind-steps';
import {
  button,
  click,
  dialog,
  dialogs,
  draw,
  screen,
  titleOf,
  unmount,
  until,
} from './blind-dialog.fixtures';

const LABELS = ['Longsword', 'Rapier', 'Sabre'];
const LABELLED: MatchInfo = { ...BLIND, seatWeapons: LABELS };
const START = { kind: 'start' } as const;
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT_WORDS, networkStatus: 'offline' });

/** Each line of the entry: its number's words and its label (null: none). */
const lines = () =>
  [...(dialog()?.querySelectorAll('li') ?? [])].map((line) => [
    line.querySelector('span')?.textContent,
    line.querySelector('[data-testid="pad-weapon"]')?.textContent ?? null,
  ]);

/** Where each line of the entry draws its select: the same place on every line lines them up. */
const selectPlaces = () =>
  [...(dialog()?.querySelectorAll('li') ?? [])].map((line) =>
    [...line.children].indexOf(line.querySelector('select')!),
  );

/** The reveal's two lists: each line's words. */
const revealed = () =>
  [...(dialog()?.querySelectorAll('section') ?? [])].map((list) =>
    [...list.querySelectorAll('li')].map((line) => line.textContent),
  );

async function openEntry(match: MatchInfo): Promise<void> {
  await draw(match);
  await act(async () => screen.picker!.ask(START, pressStart));
  await until(() => dialogs() > 0, 'a dialog opens');
}

/** Both captains confirm their Order as proposed: the reveal. */
async function reveal(): Promise<void> {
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

describe('the label in the blind Order dialog', () => {
  it("each line of Lyon's entry shows its number's label; a moved line keeps it", async () => {
    await openEntry(LABELLED);
    expect(lines()).toEqual([
      ['Number 1', 'Longsword'],
      ['Number 2', 'Rapier'],
      ['Number 3', 'Sabre'],
    ]);

    await click('Move Chloé up');
    await click('Move Chloé up');
    expect(lines()).toEqual([
      ['Number 3', 'Sabre'],
      ['Number 1', 'Longsword'],
      ['Number 2', 'Rapier'],
    ]);
  });

  it('the reveal shows each number with its label', async () => {
    await openEntry(LABELLED);
    await click('Move Chloé up');
    await click('Move Chloé up');
    await reveal();

    expect(revealed()).toEqual([
      ['ChloéNumber 3Sabre', 'AnnaNumber 1Longsword', 'BenNumber 2Rapier'],
      ['XavierNumber 1Longsword', 'YannNumber 2Rapier', 'ZoéNumber 3Sabre'],
    ]);
  });

  // A number with no label keeps the label's empty column, so every select (and, on the reveal,
  // every "Number N") lines up.
  it('1 Longsword, 2 none, 3 Sabre: number 2 draws the empty column, entry and reveal', async () => {
    await openEntry({ ...BLIND, seatWeapons: ['Longsword', null, 'Sabre'] });
    expect(lines()).toEqual([
      ['Number 1', 'Longsword'],
      ['Number 2', null],
      ['Number 3', 'Sabre'],
    ]);
    expect(selectPlaces()).toEqual([2, 2, 2]);

    await reveal();
    const columns = [...dialog()!.querySelectorAll('section li')].map(
      (line) => line.lastElementChild?.childElementCount,
    );
    expect(columns).toEqual([1, 1, 1, 1, 1, 1]);
    // The fixed column leaves a long one-word name less room: the line wraps, and the number and
    // its label go under the name, at the right; the name is never cut (measured at 768 px).
    const line = dialog()!.querySelector('section li')!;
    expect(line.className.split(' ')).toContain('flex-wrap');
    expect(line.lastElementChild!.className.split(' ')).toContain('ml-auto');
  });

  it('a bout with no list draws no label, and no column', async () => {
    await openEntry(BLIND);

    expect(lines()).toEqual([
      ['Number 1', null],
      ['Number 2', null],
      ['Number 3', null],
    ]);
    expect(dialog()?.querySelector('[data-testid="pad-weapon"]')).toBeNull();
    expect(selectPlaces()).toEqual([1, 1, 1]);
  });
});

describe('the sides of the blind entry (Call 75)', () => {
  it('carry the list only when it holds a label; with none they are as before 7c', () => {
    expect(blindSides(LABELLED).map((side) => side.weapons)).toEqual([LABELS, LABELS]);
    for (const match of [BLIND, { ...BLIND, seatWeapons: [] }]) {
      expect(blindSides(match)).toEqual([
        { corner: 'red', teamId: LYON, teamName: 'Lyon', team: BLIND.redTeam },
        { corner: 'blue', teamId: PARIS, teamName: 'Paris', team: BLIND.blueTeam },
      ]);
      expect(blindSides(match).some((side) => 'weapons' in side)).toBe(false);
    }
  });

  it('the Order entered is the same with and without the list', () => {
    const places: EntryPlace[] = [
      { position: 3, teamSlotId: 'slot-chloe' },
      { position: 1, teamSlotId: 'slot-anna' },
      { position: 2, teamSlotId: 'slot-dan' },
    ];
    const [labelled] = blindSides(LABELLED);
    const [bare] = blindSides(BLIND);

    expect(entryOf(labelled!, places)).toEqual(entryOf(bare!, places));
  });
});
