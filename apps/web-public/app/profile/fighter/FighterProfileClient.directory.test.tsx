// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';
import {
  answer,
  closeProfile,
  dashboardOf,
  DASHBOARD,
  openProfile,
  page,
  press,
  profileOf,
  SAVE,
  type,
} from './fighter-profile-page.fixtures';

/** The two directory choices: what a save sends, and that the switches show what the server stored. */

const LISTED = 'Appear in the public fighter directory';
const INDEXABLE = 'Let search engines index my profile';

const choice = (words: string) =>
  [...document.querySelectorAll('label')]
    .find((label) => label.textContent?.includes(words))!
    .querySelector('input')!;
const shown = () => [choice(LISTED).checked, choice(INDEXABLE).checked];
const tick = (words: string) => act(() => choice(words).click());

/**
 * Opens the page on a stored pair. `stores` is what the server keeps of a save, else what it was
 * sent; the first saves get the `failures`.
 */
async function openWith(
  stored: [boolean, boolean],
  stores?: [boolean, boolean],
  failures: Array<ReturnType<typeof answer>> = [],
) {
  const columns = ([listed, indexable]: [boolean, boolean]) => ({
    hema_ratings_id: '990001',
    listed_in_directory: listed,
    search_indexable: indexable,
  });
  const saves: Array<Record<string, unknown>> = [];
  await openProfile({
    [DASHBOARD]: answer(200, dashboardOf(columns(stored))),
    [SAVE]: (body) => {
      saves.push(body);
      const failure = failures[saves.length - 1];
      if (failure) return failure(body);
      const sent = [body.listedInDirectory, body.searchIndexable] as [boolean, boolean];
      const kept = body.listedInDirectory === undefined ? stored : sent;
      return answer(200, profileOf(columns(stores ?? kept)))({});
    },
  });
  return saves;
}

const FAULT = answer(500, { status: 500 });
const TAKEN = answer(409, { status: 409, code: HEMA_RATINGS_ID_TAKEN_CODE });
const numberBox = () => document.querySelector<HTMLInputElement>('#hema-ratings-number')!;

afterEach(closeProfile);

describe('the directory choices of the profile page', () => {
  it('unticking the directory sends both off, and both stay off after the save', async () => {
    const saves = await openWith([true, true]);
    tick(LISTED);
    await press('Save');
    expect(saves).toEqual([
      expect.objectContaining({ listedInDirectory: false, searchIndexable: false }),
    ]);
    expect(page()).toContain('Profile saved.');
    expect(shown()).toEqual([false, false]);
  });

  it('ticking the search engines sends both on', async () => {
    const saves = await openWith([true, false]);
    tick(INDEXABLE);
    await press('Save');
    expect(saves).toEqual([
      expect.objectContaining({ listedInDirectory: true, searchIndexable: true }),
    ]);
    expect(shown()).toEqual([true, true]);
  });

  it('shows what the server stored, not what was ticked', async () => {
    await openWith([true, true], [true, false]);
    tick(LISTED);
    await press('Save');
    expect(shown()).toEqual([true, false]);
  });

  // The server dates each choice it is sent: a save of a bio is not one.
  it('a save that did not touch them sends neither', async () => {
    const saves = await openWith([true, false]);
    await press('Save');
    expect(saves).toHaveLength(1);
    expect(saves[0]).not.toHaveProperty('listedInDirectory');
    expect(saves[0]).not.toHaveProperty('searchIndexable');
    expect(shown()).toEqual([true, false]);
  });

  // The server writes the profile before its lists: a failed save may have stored the choice.
  it('a choice reversed after a failed save is sent, though it is the one first loaded', async () => {
    const saves = await openWith([false, false], undefined, [FAULT]);
    tick(LISTED);
    await press('Save');
    expect(page()).toContain('Could not save profile.');
    tick(LISTED);
    await press('Save');
    expect(saves[1]).toMatchObject({ listedInDirectory: false, searchIndexable: false });
    expect(page()).toContain('Profile saved.');

    // That save succeeded: what the server holds is known again.
    await press('Save');
    expect(saves).toHaveLength(3);
    expect(saves[2]).not.toHaveProperty('listedInDirectory');
    expect(saves[2]).not.toHaveProperty('searchIndexable');
  });

  const AS_LOADED = { listedInDirectory: false, searchIndexable: false, hemaRatingsId: '990001' };

  // The refusal writes nothing, so what the failed save before it stored is still not known.
  it('a number refused as taken after a failed save: the next save sends the choices and the number', async () => {
    const saves = await openWith([false, false], undefined, [FAULT, TAKEN]);
    tick(LISTED);
    await press('Save');
    tick(LISTED);
    type(numberBox(), '990002');
    await press('Save');
    expect(page()).toContain('is already on another profile.');
    type(numberBox(), '990001');
    await press('Save');
    expect(saves[2]).toMatchObject(AS_LOADED);
    expect(page()).toContain('Profile saved.');
  });

  it('two failures in a row, then a success: that one sends them, and the next one does not', async () => {
    const saves = await openWith([false, false], undefined, [FAULT, FAULT]);
    tick(LISTED);
    await press('Save');
    tick(LISTED);
    await press('Save');
    expect(page()).toContain('Could not save profile.');
    await press('Save');
    expect(saves[2]).toMatchObject(AS_LOADED);
    expect(page()).toContain('Profile saved.');

    await press('Save');
    expect(saves).toHaveLength(4);
    for (const field of Object.keys(AS_LOADED)) expect(saves[3]).not.toHaveProperty(field);
  });
});
