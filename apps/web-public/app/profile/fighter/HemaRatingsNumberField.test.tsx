// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';
import {
  answer,
  button,
  closeProfile,
  dashboardOf,
  DASHBOARD,
  openProfile,
  page,
  press,
  profileOf,
  SAVE,
  settled,
  type,
} from './fighter-profile-page.fixtures';

/** A Fighter sets their own HEMA Ratings number on their profile page. */

const TAKEN = 'This HEMA Ratings number is already on another profile. Write to a super admin.';
/** Beside Save, where the box may hold another number: it names the refused one. */
const TAKEN_990002 =
  'HEMA Ratings number 990002 is already on another profile. Write to a super admin.';
const DIGITS = 'Enter the number in digits only, 10 at most.';
const FIX = 'Nothing was saved. Fix the fields marked in red.';

const box = () => document.querySelector<HTMLInputElement>('#hema-ratings-number')!;
/** What a screen reader adds after the name of the box. */
const described = () =>
  (box().getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => document.getElementById(id)?.textContent)
    .join(' | ');

/** The error beside the Save button. */
const beside = () => button('Save')!.parentElement!.querySelector('[role="alert"]')?.textContent;

/** Opens the page on a profile that holds `stored`; records every save, answered by `save`. */
async function openWith(
  stored: string | null,
  {
    save = ({ hemaRatingsId = stored }) =>
      answer(200, profileOf({ hema_ratings_id: hemaRatingsId as string | null }))({}),
    ...options
  }: {
    save?: (body: Record<string, unknown>) => Response | Promise<Response>;
    locale?: 'en' | 'fr';
    onDirtyChange?: (dirty: boolean) => void;
  } = {},
) {
  const saves: Array<Record<string, unknown>> = [];
  await openProfile(
    {
      [DASHBOARD]: answer(200, dashboardOf({ hema_ratings_id: stored })),
      [SAVE]: (body) => {
        saves.push(body);
        return save(body);
      },
    },
    options,
  );
  return saves;
}

afterEach(closeProfile);

describe('the HEMA Ratings number box', () => {
  it('shows the saved number, and nothing when there is none', async () => {
    await openWith('990001');
    expect(box().value).toBe('990001');
    closeProfile();
    await openWith(null);
    expect(box().value).toBe('');
  });

  it('is named by its label, asks a phone for digits, and says where the number is', async () => {
    await openWith(null);
    expect([...box().labels!].map((label) => label.textContent)).toEqual(['HEMA Ratings number']);
    expect(box().type).toBe('text');
    expect(box().inputMode).toBe('numeric');
    expect(described()).toBe(
      'Open your page on hemaratings.com. Your number is in its address: hemaratings.com/fighters/details/your-number/.',
    );
    const link = document.querySelector<HTMLAnchorElement>('a[href^="https://hemaratings.com"]')!;
    expect(link.href).toBe('https://hemaratings.com/fighters/');
    expect(link.closest('label')).toBeNull();
  });

  it('says it in French', async () => {
    await openWith(null, { locale: 'fr' });
    expect([...box().labels!].map((label) => label.textContent)).toEqual(['Numéro HEMA Ratings']);
    expect(described()).toBe(
      'Ouvrez votre page sur hemaratings.com. Votre numéro est dans son adresse : hemaratings.com/fighters/details/votre-numero/.',
    );
  });

  it('a save that did not touch it sends no number, even an old one that is not digits', async () => {
    const saves = await openWith('old-number');
    await press('Save');
    expect(saves).toHaveLength(1);
    expect(saves[0]).not.toHaveProperty('hemaRatingsId');
    expect(page()).toContain('Profile saved.');
  });

  it('sends a changed number without its spaces, and shows the one the server stored', async () => {
    const saves = await openWith('990001', {
      save: () => answer(200, profileOf({ hema_ratings_id: '990002' }))({}),
    });
    type(box(), ' 990002 ');
    await press('Save');
    expect(saves).toEqual([expect.objectContaining({ hemaRatingsId: '990002' })]);
    expect(box().value).toBe('990002');

    // It is the saved one now: the next save leaves it out.
    await press('Save');
    expect(saves[1]).not.toHaveProperty('hemaRatingsId');
  });

  it('shows the number the server stored, not the zero that was typed in front', async () => {
    const saves = await openWith('990001', {
      save: () => answer(200, profileOf({ hema_ratings_id: '990002' }))({}),
    });
    type(box(), '0990002');
    await press('Save');
    expect(saves).toEqual([expect.objectContaining({ hemaRatingsId: '0990002' })]);
    expect(box().value).toBe('990002');
  });

  it('an emptied box clears the number', async () => {
    const saves = await openWith('990001', {
      save: () => answer(200, profileOf({ hema_ratings_id: null }))({}),
    });
    type(box(), '');
    await press('Save');
    expect(saves).toEqual([expect.objectContaining({ hemaRatingsId: '' })]);
    expect(box().value).toBe('');
  });

  it('refuses letters and a number too long before anything is sent', async () => {
    const saves = await openWith('990001');
    for (const typed of ['99a', '10 458', '99000100011']) {
      type(box(), typed);
      await press('Save');
      expect(described(), typed).toContain(DIGITS);
      expect(box().getAttribute('aria-invalid')).toBe('true');
      expect(page()).toContain(FIX);
    }
    expect(saves).toEqual([]);

    type(box(), '990002');
    expect(box().getAttribute('aria-invalid')).toBeNull();
    await press('Save');
    expect(saves).toHaveLength(1);
  });

  it('a number another profile holds: says so at the box and keeps what was typed', async () => {
    await openWith('990001', {
      save: () => answer(409, { status: 409, detail: 'x', code: HEMA_RATINGS_ID_TAKEN_CODE })({}),
    });
    type(box(), '990002');
    await press('Save');
    expect(box().value).toBe('990002');
    expect(described()).toContain(TAKEN);
    expect(box().getAttribute('aria-invalid')).toBe('true');
    expect(beside()).toBe(FIX);

    // Another number typed: the box is not wrong any more, so the reason moves beside Save.
    type(box(), '990003');
    expect(described()).not.toContain(TAKEN);
    expect(beside()).toBe(TAKEN_990002);
  });

  it('names the refused number in French too', async () => {
    await openWith('990001', {
      locale: 'fr',
      save: () => answer(409, { status: 409, code: HEMA_RATINGS_ID_TAKEN_CODE })({}),
    });
    type(box(), '990002');
    await press('Enregistrer');
    expect(described()).toContain('Ce numéro HEMA Ratings est déjà sur un autre profil.');
    type(box(), '990003');
    expect(page()).toContain(
      'Le numéro HEMA Ratings 990002 est déjà sur un autre profil. Écrivez à un super admin.',
    );
  });

  it('a refusal that lands after the number was changed again is said beside Save', async () => {
    let refuse!: (response: Response) => void;
    await openWith('990001', { save: () => new Promise((resolve) => (refuse = resolve)) });
    type(box(), '990002');
    await press('Save');
    type(box(), '990003');
    refuse(new Response(JSON.stringify({ code: HEMA_RATINGS_ID_TAKEN_CODE }), { status: 409 }));
    await settled();
    expect(box().value).toBe('990003');
    expect(box().getAttribute('aria-invalid')).toBeNull();
    expect(beside()).toBe(TAKEN_990002);
  });

  it.each([
    ['another number', '990002'],
    ['an empty box', ''],
  ])('%s put back after a failed save is sent, then left out again', async (_, tried) => {
    let failing = true;
    const saves = await openWith('990001', {
      save: () =>
        failing
          ? answer(500, { status: 500 })({})
          : answer(200, profileOf({ hema_ratings_id: '990001' }))({}),
    });
    type(box(), tried);
    await press('Save');
    failing = false;
    type(box(), '990001');
    await press('Save');
    expect(saves[1]).toMatchObject({ hemaRatingsId: '990001' });

    await press('Save');
    expect(saves[2]).not.toHaveProperty('hemaRatingsId');
  });

  it('no number put back after a failed save clears the one it may have stored', async () => {
    let failing = true;
    const saves = await openWith(null, {
      save: () =>
        failing ? Promise.reject(new TypeError('Failed to fetch')) : answer(200, profileOf())({}),
    });
    type(box(), '990002');
    await press('Save');
    failing = false;
    type(box(), '');
    await press('Save');
    expect(saves[1]).toMatchObject({ hemaRatingsId: '' });
  });

  it('an old number that is not digits blocks no save after a failed one either', async () => {
    let failing = true;
    const saves = await openWith('old-number', {
      save: () =>
        failing
          ? answer(500, { status: 500 })({})
          : answer(200, profileOf({ hema_ratings_id: 'old-number' }))({}),
    });
    await press('Save');
    failing = false;
    await press('Save');
    expect(saves).toHaveLength(2);
    expect(saves[1]).not.toHaveProperty('hemaRatingsId');
    expect(page()).toContain('Profile saved.');
  });

  it('any other refusal keeps the page’s own sentence', async () => {
    for (const save of [
      answer(409, { status: 409, detail: 'x', code: 'another_code' }),
      answer(500, { status: 500, detail: 'Internal server error' }),
      () => new Response('<html>', { status: 502 }),
    ]) {
      await openWith('990001', { save });
      type(box(), '990002');
      await press('Save');
      expect(page()).toContain('Could not save profile.');
      expect(page()).not.toContain(TAKEN);
      closeProfile();
    }
  });

  it('takes part in the "not saved" guard', async () => {
    const onDirtyChange = vi.fn();
    await openWith('990001', { onDirtyChange });
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    type(box(), '990002');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await press('Save');
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });
});
