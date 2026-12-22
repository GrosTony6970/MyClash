// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HEMA_RATINGS_ID_MISSING_CODE,
  HEMA_RATINGS_NO_PAGE_CODE,
  HEMA_RATINGS_OFF_CODE,
  HEMA_RATINGS_UNREADABLE_CODE,
} from '@myclash/types/medal-proposals';
import {
  answer,
  button,
  closeProfile,
  page,
  press,
  profileOf,
  settled,
  type,
} from './fighter-profile-page.fixtures';
import {
  dialog,
  formMedals,
  found,
  LOOK,
  NUMBER,
  openPage,
  proposalOf,
} from './medal-import.fixtures';

/** The button "Look on HEMA Ratings": when it shows, what it asks, and what a refusal says. */

const BUTTON = 'Look on HEMA Ratings';
const ADD_NUMBER = 'Add your HEMA Ratings number first.';
const SAVE_FIRST = 'Save your profile first, then look on HEMA Ratings.';
const DIGITS = 'Your HEMA Ratings number must hold digits only. Correct it first.';

const numberBox = () => document.querySelector<HTMLInputElement>('#hema-ratings-number')!;
const linkToNumber = () =>
  document.querySelector<HTMLAnchorElement>('a[href="#hema-ratings-number"]')?.textContent;

/** An answer the test gives when it wants. */
function held() {
  let give!: (response: Response) => void;
  const look = () => new Promise<Response>((resolve) => (give = resolve));
  return { look, give: (body: unknown) => give(new Response(JSON.stringify(body))) };
}

/** A refusal of the API; its own English must never reach the screen. */
const refusedBy = (status: number, code: string) => () =>
  new Response(JSON.stringify({ status, code, detail: 'Words of the server.' }), { status });

afterEach(closeProfile);

describe('the button "Look on HEMA Ratings"', () => {
  it('shows for a saved number, and asks nothing before it is pressed', async () => {
    const { asked } = await openPage();
    expect(button(BUTTON)).toBeDefined();
    expect(asked).not.toContain(LOOK);
  });

  it('no number: one sentence that leads to the number box', async () => {
    await openPage({ profile: { hema_ratings_id: null } });
    expect(button(BUTTON)).toBeUndefined();
    expect(linkToNumber()).toBe(ADD_NUMBER);
  });

  it('a typed number that is not saved: asks to save first, and works after the save', async () => {
    await openPage({
      profile: { hema_ratings_id: null },
      save: () => answer(200, profileOf({ hema_ratings_id: '990002' }))({}),
    });
    type(numberBox(), '990002');
    expect(button(BUTTON)).toBeUndefined();
    expect(page()).toContain(SAVE_FIRST);
    await press('Save');
    expect(page()).not.toContain(SAVE_FIRST);
    expect(button(BUTTON)).toBeDefined();
  });

  it('an emptied box asks for a number, not for a save', async () => {
    await openPage();
    type(numberBox(), '');
    expect(button(BUTTON)).toBeUndefined();
    expect(linkToNumber()).toBe(ADD_NUMBER);
  });

  it('a saved number that is not digits: asks to correct it', async () => {
    await openPage({ profile: { hema_ratings_id: 'old-number' } });
    expect(button(BUTTON)).toBeUndefined();
    expect(linkToNumber()).toBe(DIGITS);
  });

  it('cannot be pressed while the call runs', async () => {
    const answerLater = held();
    const { asked } = await openPage({ look: answerLater.look });
    await press(BUTTON);
    expect(button(BUTTON)!.disabled).toBe(true);
    expect(button(BUTTON)!.getAttribute('aria-busy')).toBe('true');
    button(BUTTON)!.click();
    answerLater.give({ proposals: [proposalOf()] });
    await settled();
    expect(asked.filter((request) => request === LOOK)).toHaveLength(1);
    expect(button(BUTTON)!.disabled).toBe(false);
    expect(dialog()).not.toBeNull();
  });

  it('no medal: says so, and opens no empty list', async () => {
    await openPage({ look: found() });
    await press(BUTTON);
    expect(page()).toContain('No medal found on your HEMA Ratings page.');
    expect(dialog()).toBeNull();
  });

  it('says it in an element that was there before the press, so a screen reader hears it', async () => {
    await openPage({ look: found() });
    const status = button(BUTTON)!.parentElement!.querySelector('[role="status"]')!;
    expect(status.textContent).toBe('');
    await press(BUTTON);
    expect(status.isConnected).toBe(true);
    expect(status.textContent).toBe('No medal found on your HEMA Ratings page.');
  });

  it.each([
    ['no medal', { proposals: [] }, 200],
    ['a refusal', { status: 503 }, 503],
  ])('%s gives the focus back to the button', async (_, body, status) => {
    let give!: (response: Response) => void;
    await openPage({ look: () => new Promise((resolve) => (give = resolve)) });
    button(BUTTON)!.focus();
    await press(BUTTON);
    // What a browser does with the focus of a button that gets disabled.
    act(() => button(BUTTON)!.blur());
    expect(document.activeElement).toBe(document.body);
    const focus = vi.spyOn(button(BUTTON)!, 'focus');
    give(new Response(JSON.stringify(body), { status }));
    await settled();
    expect(document.activeElement).toBe(button(BUTTON));
    // She may have scrolled away meanwhile: the page stays where she is.
    expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
  });

  it('takes no focus from a box she went to meanwhile', async () => {
    const answerLater = held();
    await openPage({ look: answerLater.look });
    await press(BUTTON);
    act(() => numberBox().focus());
    answerLater.give({ proposals: [] });
    await settled();
    expect(page()).toContain('No medal found on your HEMA Ratings page.');
    expect(document.activeElement).toBe(numberBox());
  });
});

describe('a list is the one of the number saved now', () => {
  it('asks again at each press', async () => {
    const { routes } = await openPage({ look: found(proposalOf()) });
    await press(BUTTON);
    await press('Cancel');
    routes[LOOK] = found(proposalOf({ competition: 'Tournoi Fictif' }));
    await press(BUTTON);
    expect(dialog()!.textContent).toContain('Tournoi Fictif');
    expect(dialog()!.textContent).not.toContain('Open de Test');
  });

  it('drops an answer that lands after another number was saved', async () => {
    const answerLater = held();
    const { routes } = await openPage({
      look: answerLater.look,
      save: () => answer(200, profileOf({ hema_ratings_id: '990002' }))({}),
    });
    await press(BUTTON);
    type(numberBox(), '990002');
    await press('Save');
    routes[LOOK] = found(proposalOf({ competition: 'Tournoi Fictif' }));
    await press(BUTTON);
    answerLater.give({ proposals: [proposalOf()] });
    await settled();
    expect(dialog()!.textContent).toContain('Tournoi Fictif');
    expect(dialog()!.textContent).not.toContain('Open de Test');
  });

  it('a save that brings back a number set in another tab drops the open list and a late answer', async () => {
    for (const late of [false, true]) {
      const answerLater = held();
      let store!: (response: Response) => void;
      await openPage({
        look: late ? answerLater.look : found(proposalOf()),
        save: () => new Promise((resolve) => (store = resolve)),
      });
      await press('Save');
      await press(BUTTON);
      expect(dialog() !== null).toBe(!late);
      store(new Response(JSON.stringify(profileOf({ hema_ratings_id: '990002' }))));
      await settled();
      if (late) answerLater.give({ proposals: [proposalOf()] });
      await settled();
      expect(numberBox().value).toBe('990002');
      expect(dialog()).toBeNull();
      expect(button(BUTTON)!.disabled).toBe(false);
      closeProfile();
    }
  });

  // The server writes the profile before its lists: a failed save may have stored a number.
  it('after a failed save: no button before a save succeeds, though the first number is back', async () => {
    let failing = true;
    await openPage({
      look: found(proposalOf()),
      save: () => answer(failing ? 500 : 200, profileOf({ hema_ratings_id: NUMBER }))({}),
    });
    type(numberBox(), '990002');
    await press('Save');
    type(numberBox(), NUMBER);
    expect(button(BUTTON)).toBeUndefined();
    expect(page()).toContain(SAVE_FIRST);
    failing = false;
    await press('Save');
    expect(page()).not.toContain(SAVE_FIRST);
    expect(button(BUTTON)).toBeDefined();
  });

  it('closes when a save lands with another number', async () => {
    let store!: (response: Response) => void;
    await openPage({
      look: found(proposalOf()),
      save: () => new Promise((resolve) => (store = resolve)),
    });
    type(numberBox(), '990002');
    await press('Save');
    type(numberBox(), NUMBER);
    await press(BUTTON);
    expect(dialog()).not.toBeNull();
    store(new Response(JSON.stringify(profileOf({ hema_ratings_id: '990002' }))));
    await settled();
    expect(dialog()).toBeNull();
    expect(page()).toContain(SAVE_FIRST);
  });
});

describe('what a refusal says', () => {
  const NO_ANSWER = [
    'HEMA Ratings did not answer. Try again later.',
    "HEMA Ratings n'a pas répondu. Réessayez plus tard.",
  ] as const;
  const FAULT = ['Something went wrong.', 'Une erreur est survenue.'] as const;
  const NO_PAGE = [
    'HEMA Ratings has no page for this number. Check it.',
    "HEMA Ratings n'a pas de page pour ce numéro. Vérifiez-le.",
  ] as const;

  const CASES: Array<[string, () => Response | Promise<Response>, readonly [string, string]]> = [
    ['HEMA Ratings did not answer', refusedBy(503, 'service_unavailable'), NO_ANSWER],
    ['a 503 with no body of ours', () => new Response('<html>', { status: 503 }), NO_ANSWER],
    [
      'the kill switch',
      refusedBy(503, HEMA_RATINGS_OFF_CODE),
      [
        'HEMA Ratings is switched off in MyClash for now. Try again later.',
        'HEMA Ratings est désactivé dans MyClash pour le moment. Réessayez plus tard.',
      ],
    ],
    [
      'a page MyClash cannot read',
      refusedBy(503, HEMA_RATINGS_UNREADABLE_CODE),
      [
        'MyClash could not read this HEMA Ratings page. Check your number. You can also add your medals by hand.',
        "MyClash n'a pas pu lire cette page HEMA Ratings. Vérifiez votre numéro. Vous pouvez aussi ajouter vos médailles à la main.",
      ],
    ],
    // Her five an hour, or the limit that everybody at her address shares.
    [
      'too many requests',
      refusedBy(429, 'too_many_requests'),
      ['Too many requests. Try again later.', 'Trop de demandes. Réessayez plus tard.'],
    ],
    ['a number with no page', refusedBy(409, HEMA_RATINGS_NO_PAGE_CODE), NO_PAGE],
    [
      'the number is gone from the server',
      refusedBy(409, HEMA_RATINGS_ID_MISSING_CODE),
      [ADD_NUMBER, "Ajoutez d'abord votre numéro HEMA Ratings."],
    ],
    ['a 409 of another kind', refusedBy(409, 'conflict'), FAULT],
    ['a fault of ours', refusedBy(500, 'internal_error'), FAULT],
    ['no Fighter profile any more', refusedBy(404, 'not_found'), FAULT],
    [
      'no network',
      () => Promise.reject(new TypeError('Failed to fetch')),
      [
        'Could not reach the server. Check your connection and try again.',
        'Serveur injoignable. Vérifiez votre connexion puis réessayez.',
      ],
    ],
  ];

  it.each(CASES)('%s', async (_case, look, inEach) => {
    for (const [locale, name, words] of [
      ['en', BUTTON, inEach[0]],
      ['fr', 'Regarder sur HEMA Ratings', inEach[1]],
    ] as const) {
      await openPage({ look, locale });
      await press(name);
      const alerts = [...document.querySelectorAll('[role="alert"]')].map((a) => a.textContent);
      expect(alerts).toEqual([words]);
      expect(page()).not.toContain('Words of the server.');
      expect(button(name)!.disabled).toBe(false);
      expect(dialog()).toBeNull();
      closeProfile();
    }
  });

  it.each([
    ['a number with no page', HEMA_RATINGS_NO_PAGE_CODE, NO_PAGE[0]],
    ['the number is gone from the server', HEMA_RATINGS_ID_MISSING_CODE, ADD_NUMBER],
  ])('%s: the sentence leads to the number box', async (_case, code, words) => {
    await openPage({ look: refusedBy(409, code) });
    await press(BUTTON);
    expect(linkToNumber()).toBe(words);
    expect(numberBox()).not.toBeNull();
  });

  it('a press takes the last refusal away', async () => {
    const { routes } = await openPage({ look: refusedBy(503, 'service_unavailable') });
    await press(BUTTON);
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(1);
    routes[LOOK] = found(proposalOf());
    await press(BUTTON);
    expect(document.querySelectorAll('[role="alert"]')).toHaveLength(0);
  });
});

describe('the login', () => {
  const ME = 'GET /api/v1/me';

  it('a login that lapsed is renewed once, and the list opens', async () => {
    let lapsed = true;
    const { asked, routes } = await openPage({
      look: () => (lapsed ? answer(401, {})({}) : found(proposalOf())({})),
    });
    Object.assign(routes, {
      [ME]: () => {
        lapsed = false;
        return answer(200, { type: 'claimed' })({});
      },
    });
    await press(BUTTON);
    expect(asked.slice(-3)).toEqual([LOOK, ME, LOOK]);
    expect(dialog()).not.toBeNull();
  });

  it('a login that ended says so', async () => {
    const { routes } = await openPage({
      look: answer(401, { status: 401, code: 'unauthorized', detail: 'Unauthorized' }),
    });
    Object.assign(routes, { [ME]: answer(200, { type: 'anonymous' }) });
    await press(BUTTON);
    expect(page()).toContain('Your session has expired');
  });
});

describe('the medals added, then the save', () => {
  const OLD = { competition: 'Vieux Trophée', year: 2019, rank: 2, weapon: 'Sabre' };
  const LONGSWORD = { competition: 'Open de Test', year: 2025, rank: 1, weapon: 'Longsword' };
  const SABRE = { competition: 'Coupe d’Essai', year: 2024, rank: 3, weapon: 'Sabre' };
  const look = found(
    proposalOf(),
    proposalOf({ key: '2|A', ...SABRE, rank: 3, stage: 'Bronze Medal Match' }),
  );
  const profile = { hema_ratings_id: NUMBER, medals: [OLD] };

  it('sends the old rows and the new ones', async () => {
    const onDirtyChange = vi.fn();
    const { saves } = await openPage({ profile, look, onDirtyChange });
    await press(BUTTON);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
    await press('Add 2 medals');
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
    await press('Save');
    expect(saves.map((body) => body.medals)).toEqual([[OLD, LONGSWORD, SABRE]]);
    expect(onDirtyChange).toHaveBeenLastCalledWith(false);
  });

  it('a save refused by a login that ended keeps them on screen, not saved', async () => {
    const onDirtyChange = vi.fn();
    const { routes } = await openPage({ profile, look, onDirtyChange, save: answer(401, {}) });
    Object.assign(routes, { 'GET /api/v1/me': answer(200, { type: 'anonymous' }) });
    await press(BUTTON);
    await press('Add 2 medals');
    await press('Save');
    expect(page()).toContain('Could not save profile.');
    expect(formMedals()).toHaveLength(3);
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);
  });
});
