// @vitest-environment jsdom
/**
 * A damaged weapon list in the tablet's copy of a bout (slice 7c; hard rule 3; review C3's I1):
 * Lina's tablet opens a team bout with no network, and the copy's `seatWeapons` is not the list
 * the one writer stores (a damaged row, a future second writer). The bout screen still opens: the
 * picker's sides, the blind Order's sides and the drawn list read the value through the one reader
 * (`@myclash/types/seat-weapons`), so nothing throws, and only a string entry is a label.
 *
 * Lyon (3 seats): Anna 1, Ben 2, seat 3 empty, Chloé a Reserve. Paris (3 seats): Marc 1.
 */
import 'fake-indexeddb/auto';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SideList } from '../components/WhoStartsDialog';
import { blindSides } from '../hooks/blind-steps';
import { START, TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { questionOf, type SideQuestion } from '../lib/fighter-picker';
import { db } from './db';
import { keptBout } from './kept-bout';

vi.mock('@myclash/next-i18n/client', async () => {
  const { createTranslator } = await import('@myclash/i18n/runtime');
  const { messages } = await import('@myclash/i18n/staff');
  const t = createTranslator(messages.en);
  return { useI18n: () => ({ t }) };
});

/** The copy of bout m1 as the tablet holds it, with `seatWeapons` as given. */
async function keptWith(seatWeapons: unknown) {
  await db.reads.put({ path: 'bout/m1', body: { ...TEAM_BOUT, seatWeapons }, fetchedAt: 1_000 });
  return (await keptBout('m1'))!.match;
}

/** Each drawn entry of a side: its name's words and its label (null: none). */
function drawn(side: SideQuestion) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    createElement(SideList, { side, chosen: side.chosen, onPick: () => undefined }),
  );
  return [...host.querySelectorAll('[data-testid="who-starts-entry"]')].map(
    (entry) => entry.querySelector('[data-testid="pad-weapon"]')?.textContent ?? null,
  );
}

beforeEach(async () => {
  await db.reads.clear();
});

describe('a damaged weapon list in the copy of a bout', () => {
  it.each([['Rapier'], [42], [true], [{}], [{ 0: 'Rapier' }], [[{}]], [[{}, { name: 'Sabre' }]]])(
    'the value %j: no label, and nothing throws',
    async (value) => {
      const match = await keptWith(value);

      const question = questionOf(match, [], START, {}, null);
      expect(question?.sides).toHaveLength(2);
      expect(question?.sides.some((side) => 'weapons' in side)).toBe(false);
      expect(blindSides(match).some((side) => 'weapons' in side)).toBe(false);
      expect(question!.sides.map(drawn)).toEqual([
        [null, null, null, null],
        [null, null, null],
      ]);
    },
  );

  it('the list [1, "Rapier"]: number 2 shows "Rapier", the number entry is no label', async () => {
    const match = await keptWith([1, 'Rapier']);

    const question = questionOf(match, [], START, {}, null);
    expect(question?.sides.map((side) => side.weapons)).toEqual([
      [null, 'Rapier'],
      [null, 'Rapier'],
    ]);
    expect(blindSides(match).map((side) => side.weapons)).toEqual([
      [null, 'Rapier'],
      [null, 'Rapier'],
    ]);
    // Lyon: Anna (1), Ben (2), Fighter 3, Chloé (goes on as 1); Paris: Marc (1), Fighters 2-3.
    expect(question!.sides.map(drawn)).toEqual([
      [null, 'Rapier', null, null],
      [null, 'Rapier', null],
    ]);
  });
});
