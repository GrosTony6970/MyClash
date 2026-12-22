import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import {
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import AdminWeaponsPage from './page';

/**
 * A super admin writes the names HEMA Ratings gives a weapon, separated by commas: a new spelling is
 * one edit on this page.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin/weapons',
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

const SAVE = 'PATCH /api/v1/admin/weapons/w-side';
const SIDESWORD = {
  id: 'w-side',
  slug: 'sidesword',
  name: 'Sidesword',
  active: true,
  usageCount: 3,
  hema_ratings_names: ['Sidesword', 'Old Spelling'],
};

let page: OpenedPage;
afterEach(() => page.unmount());

const text = () => document.body.textContent ?? '';
const dialog = () => document.querySelector('[role="dialog"]');
const press = async (label: string, within: ParentNode = document.body) => {
  const target = [...within.querySelectorAll('button')].find((b) => b.textContent === label);
  await act(async () => target!.click());
  await page.settle();
};

async function editNames(locale: 'en' | 'fr', value: string, answer: unknown = {}) {
  const t = createTranslator(getMessages(locale));
  page = await openEventPage(
    <AdminWeaponsPage />,
    { '/api/v1/admin/weapons': [SIDESWORD] },
    { [SAVE]: answer },
    { locale },
  );
  await press(t('admin.weapons.editHemaNames'));
  const field = dialog()!.querySelector('input')!;
  expect(field.value).toBe('Sidesword, Old Spelling');
  await act(async () => type(field, value));
  await press(t('admin.weapons.saveHemaNames'), dialog()!);
}
const sent = () =>
  vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'PATCH')?.[2]?.body;

describe('the HEMA Ratings names of a weapon', () => {
  it.each([
    ['en', 'HEMA Ratings names', 'As written on hemaratings.com, separated by commas.'],
    [
      'fr',
      'Noms sur HEMA Ratings',
      "Tels qu'écrits sur hemaratings.com, séparés par des virgules.",
    ],
  ] as const)(
    'are a column, and a box that says how to write them (%s)',
    async (locale, column, hint) => {
      const t = createTranslator(getMessages(locale));
      page = await openEventPage(
        <AdminWeaponsPage />,
        { '/api/v1/admin/weapons': [SIDESWORD] },
        {},
        { locale },
      );

      expect([...document.querySelectorAll('th')].map((th) => th.textContent)).toContain(column);
      expect(text()).toContain('Sidesword, Old Spelling');
      await press(t('admin.weapons.editHemaNames'));
      expect(dialog()?.textContent).toContain(hint);
    },
  );

  it('are sent as a list, each one trimmed, and the box closes', async () => {
    await editNames('en', 'Sidesword, Single Sidesword');

    expect(page.writes()).toEqual([SAVE]);
    expect(sent()).toEqual({ hemaRatingsNames: ['Sidesword', 'Single Sidesword'] });
    expect(dialog()).toBeNull();
  });

  it('are sent as an empty list when the box is emptied', async () => {
    await editNames('fr', ' , ');
    expect(sent()).toEqual({ hemaRatingsNames: [] });
    page.unmount();
    vi.mocked(apiRequest).mockReset();

    await editNames('fr', '');
    expect(sent()).toEqual({ hemaRatingsNames: [] });
  });

  // During a deploy the page can be newer than the API: its answer has no such column yet.
  it('are none on an answer of the API before it had them, and the page still works', async () => {
    const { hema_ratings_names: _names, ...older } = SIDESWORD;
    page = await openEventPage(<AdminWeaponsPage />, { '/api/v1/admin/weapons': [older] }, {});

    expect(text()).toContain('Sidesword');
    await press('Edit names');
    expect(dialog()!.querySelector('input')!.value).toBe('');
  });

  it('stay in the box when the server refuses, with its reason', async () => {
    const reason = '"Sabre" is already a name of the weapon "Sabre"';
    await editNames(
      'en',
      'Sabre',
      refused({
        ok: false,
        kind: 'http',
        status: 409,
        detail: reason,
        validationErrors: null,
        code: null,
        details: null,
      }),
    );

    expect(text()).toContain(reason);
    expect(dialog()!.querySelector('input')!.value).toBe('Sabre');
  });
});
