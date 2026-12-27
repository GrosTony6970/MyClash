import { act, type ReactNode } from 'react';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { PresentationTextRow } from '@myclash/types/presentation';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FAILED_READ,
  FORBIDDEN_READ,
  openArchivedPage,
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../archived-page.fixtures';
import PersonsPage from './page';

/**
 * The organiser's list of the Fighters' short texts for the big screen (ruling 1825), the third list
 * of the Participants page: what the TV will show, where it comes from, and the three presses.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/persons',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const TEXTS = '/api/v1/events/ev1/presentation-texts';
const PUT_ANNA = 'PUT /api/v1/persons/p-anna/presentation-text';
const TAB = 'Big screen texts';

const row = (over: Partial<PresentationTextRow> = {}): PresentationTextRow => ({
  personId: 'p-anna',
  name: 'Anna Verdier',
  clubName: 'Lyon Longsword',
  tournamentNames: ['Longsword Open'],
  profileText: 'Never late.',
  eventText: null,
  source: 'profile',
  ...over,
});
const FAULT = refused({
  ok: false,
  kind: 'http',
  status: 500,
  detail: null,
  validationErrors: null,
  code: null,
  details: null,
});

const reads = (texts: unknown) => ({
  '/api/v1/events/ev1/persons': [],
  '/api/v1/events/ev1/registrations': [],
  '/api/v1/events/ev1/tournaments': [],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/events/ev1/instructors': [],
  [TEXTS]: texts,
});

let page: OpenedPage;
afterEach(() => page.unmount());

const button = (label: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label);
async function press(label: string, within?: ParentNode) {
  await act(async () => button(label, within)!.click());
  await page.settle();
}

/** The page at its texts, over what the server holds: a save's answer may change it. */
async function openTexts(texts: unknown, taken: Record<string, unknown> = {}) {
  window.history.replaceState(null, '', '/#presentation-texts');
  page = await openEventPage(
    <PersonsPage />,
    {
      '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'published' },
      ...reads(texts),
    },
    taken,
  );
}

/** Each row's cells, and its buttons. */
const table = () =>
  [...document.body.querySelectorAll('tbody tr')].map((tr) => ({
    cells: [...tr.querySelectorAll('td')].slice(0, 4).map((cell) => cell.textContent),
    presses: [...tr.querySelectorAll('button')].map((b) => b.textContent),
  }));
/** What the last save sent. */
const sent = () =>
  vi.mocked(apiRequest).mock.calls.findLast(([, , init]) => init?.method === 'PUT');
const reading = () => vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === TEXTS).length;
/** What the page says politely, once done: the toasts, without their mark. */
const said = () =>
  [...document.body.querySelectorAll('[aria-live="polite"] [role="status"]')].map(
    (toast) => toast.lastElementChild?.textContent,
  );
/** The one button that every row keeps, whatever its text is. */
const changeOf = (name: string) =>
  button(
    'Change for this Event',
    [...document.body.querySelectorAll('tbody tr')].find((tr) => tr.textContent?.includes(name)),
  );
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]');
const box = () => dialog()!.querySelector('input')!;

describe('the list', () => {
  it('says what the TV will show, where it comes from, and offers what changes it', async () => {
    await openTexts([
      row(),
      row({
        personId: 'p-chloe',
        name: 'Chloé Marchand',
        clubName: null,
        eventText: 'Champion 2025.',
        source: 'event',
      }),
      row({ personId: 'p-ines', name: 'Inès Roche', eventText: 'A joke.', source: 'hidden' }),
      row({ personId: 'p-zoe', name: 'Zoé Petit', profileText: null }),
    ]);
    const CHANGE = 'Change for this Event';
    const PROFILE = "Use the profile's text";
    expect(table()).toEqual([
      {
        cells: ['Anna VerdierLongsword Open', 'Lyon Longsword', 'Never late.', 'From the profile'],
        presses: [CHANGE, 'Hide'],
      },
      {
        cells: ['Chloé MarchandLongsword Open', '—', 'Champion 2025.', 'For this Event'],
        presses: [CHANGE, 'Hide', PROFILE],
      },
      {
        cells: ['Inès RocheLongsword Open', 'Lyon Longsword', 'No text', 'Hidden'],
        presses: [CHANGE, PROFILE],
      },
      {
        cells: ['Zoé PetitLongsword Open', 'Lyon Longsword', 'No text', 'From the profile'],
        presses: [CHANGE, 'Hide'],
      },
    ]);
  });

  it('shows a text with markup as it was typed', async () => {
    await openTexts([row({ profileText: '<b>Anna</b>' })]);
    expect(table()[0]!.cells[2]).toBe('<b>Anna</b>');
    expect(document.body.querySelector('tbody b')).toBeNull();
  });

  it('is a list of its own in the address, beside the two others', async () => {
    page = await openEventPage(<PersonsPage />, {
      '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'published' },
      ...reads([row()]),
    });
    const open = () => document.body.querySelector('[aria-selected="true"]')?.textContent;
    expect(open()).toBe('Persons');
    await press(TAB);
    expect(open()).toBe(TAB);
    expect(window.location.hash).toBe('#presentation-texts');
    expect(table()[0]!.cells[2]).toBe('Never late.');
    await press('Waiting list');
    expect(window.location.hash).toBe('#waiting-list');
    await press('Persons');
    expect(window.location.hash).toBe('');
  });

  it.each([
    ['nobody can be presented', []],
    // A member below editor: the server keeps the texts from them.
    ['the reader may not read it', FORBIDDEN_READ],
  ])('is not offered when %s, and its address opens the roster', async (_name, texts) => {
    await openTexts(texts);
    expect(button(TAB)).toBeUndefined();
    expect(button('Persons')!.getAttribute('aria-selected')).toBe('true');
    expect(window.location.hash).toBe('');
  });

  it('a lost read says so, and is asked again', async () => {
    let answers: unknown = FAILED_READ;
    await openTexts(() => answers);
    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not load the texts.',
    );
    answers = [row()];
    await press('Retry');
    expect(table()).toHaveLength(1);
    expect(document.body.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('"Change for this Event"', () => {
  it('opens on the text shown, saves it for the Event, and reads the list again', async () => {
    let stored = [row()];
    await openTexts(() => stored, {
      [PUT_ANNA]: () => {
        stored = [row({ eventText: 'Champion 2025.', source: 'event' })];
      },
    });
    // A real press gives the button the focus; the window gives it back when it closes.
    changeOf('Anna Verdier')!.focus();
    await press('Change for this Event');
    expect(dialog()!.querySelector('h2')?.textContent).toBe('Text of Anna Verdier for this Event');
    expect([box().value, box().maxLength]).toEqual(['Never late.', 80]);
    expect(dialog()!.textContent).toContain('Characters left: 69');

    await act(async () => type(box(), 'Champion 2025.'));
    await press('Save changes', dialog()!);

    expect(sent()?.slice(1)).toEqual([
      '/api/v1/persons/p-anna/presentation-text',
      { method: 'PUT', body: { source: 'event', text: 'Champion 2025.' } },
    ]);
    expect(dialog()).toBeNull();
    expect(table()[0]!.cells.slice(2)).toEqual(['Champion 2025.', 'For this Event']);
    expect(said()).toEqual(['The text of Anna Verdier is changed for this Event.']);
    expect(document.activeElement).toBe(changeOf('Anna Verdier'));
  });

  it('opens a hidden row on the Event’s own text, still stored', async () => {
    await openTexts([row({ eventText: 'A joke.', source: 'hidden' })]);
    await press('Change for this Event');
    expect(box().value).toBe('A joke.');
  });

  it('a failed save keeps the window open, with the text and its message', async () => {
    await openTexts([row()], { [PUT_ANNA]: FAULT });
    await press('Change for this Event');
    await act(async () => type(box(), 'Champion 2025.'));
    await press('Save changes', dialog()!);

    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe('Could not save the text.');
    expect(box().value).toBe('Champion 2025.');
    expect(reading()).toBe(1);
  });

  it.each(['   ', '\u200b'])('an empty text is not sent, %j: "Hide" shows none', async (typed) => {
    await openTexts([row()]);
    await press('Change for this Event');
    await act(async () => type(box(), typed));
    await press('Save changes', dialog()!);
    expect(dialog()!.querySelector('[role="alert"]')?.textContent).toBe(
      'Write a text. To show none, use "Hide".',
    );
    expect(page.writes()).toEqual([]);
  });

  it('makes a space of a pasted line break', async () => {
    await openTexts([row({ profileText: null })]);
    await press('Change for this Event');
    const paste = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(paste, { clipboardData: { getData: () => 'Never\nlate.' } });
    await act(async () => void box().dispatchEvent(paste));
    expect(box().value).toBe('Never late.');
    expect(dialog()!.textContent).toContain('Characters left: 69');
  });
});

describe('"Hide" and "Use the profile\'s text"', () => {
  it.each([
    ['Hide', 'hidden'],
    ["Use the profile's text", 'profile'],
  ] as const)('%s sends its source alone, and reads the list again', async (label, source) => {
    await openTexts([row({ eventText: 'Champion 2025.', source: 'event' })], {
      [PUT_ANNA]: undefined,
    });
    await press(label);
    expect(sent()?.[2]).toEqual({ method: 'PUT', body: { source } });
    expect(reading()).toBe(2);
  });

  it.each([
    [
      'Hide',
      { eventText: 'Champion 2025.', source: 'hidden' },
      'The text of Anna Verdier is hidden for this Event.',
    ],
    [
      "Use the profile's text",
      { source: 'profile' },
      'The text of Anna Verdier comes from the profile again.',
    ],
  ] as const)(
    '%s takes its own button away: the focus stays on the row, and a status says what was done',
    async (label, after, words) => {
      const chloe = row({ personId: 'p-chloe', name: 'Chloé Marchand' });
      let stored = [chloe, row({ eventText: 'Champion 2025.', source: 'event' })];
      await openTexts(() => stored, {
        [PUT_ANNA]: () => {
          stored = [chloe, row(after)];
        },
      });
      const anna = document.body.querySelectorAll('tbody tr')[1]!;
      button(label, anna)!.focus();
      await press(label, anna);

      expect(button(label, anna)).toBeUndefined();
      expect(document.activeElement).toBe(changeOf('Anna Verdier'));
      expect(said()).toEqual([words]);
    },
  );

  it('a refused press says so, and changes no row', async () => {
    await openTexts([row()], { [PUT_ANNA]: FAULT });
    await press('Hide');
    expect(document.body.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not save the text.',
    );
    expect(table()[0]!.cells[3]).toBe('From the profile');
    expect(document.activeElement).toBe(changeOf('Anna Verdier'));
    expect(said()).toEqual([]);
  });
});

describe('an archived Event', () => {
  it('still shows the texts, and changes none', async () => {
    window.history.replaceState(null, '', '/#presentation-texts');
    page = await openArchivedPage(
      <PersonsPage />,
      reads([row({ eventText: 'Champion 2025.', source: 'event' })]),
    );
    expect(table()[0]!.cells[2]).toBe('Champion 2025.');
    const presses = [...document.body.querySelectorAll<HTMLButtonElement>('tbody button')];
    expect(presses.map((b) => b.disabled)).toEqual([true, true, true]);
  });
});
