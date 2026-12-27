import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import { openEventPage, refused, type, type OpenedPage } from '../archived-page.fixtures';
import PersonsPage from './page';

/**
 * The organiser picked a fighter profile, and it was erased or merged meanwhile: the add is refused, and
 * the window says to pick again, in his language (ruling 1272). Nothing was saved, so what he typed stays.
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

const READS = {
  '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'running' },
  '/api/v1/events/ev1/persons': [],
  '/api/v1/events/ev1/registrations': [],
  '/api/v1/events/ev1/tournaments': [],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/events/ev1/presentation-texts': [],
  '/api/v1/global-persons?q=Ana%20Red': [],
  '/api/v1/global-persons?q=Ana': [
    { id: 'g1', display_name: 'Ana Red', given_name: 'Ana', family_name: 'Red', clubs: null },
  ],
};
const ADD_PERSON = 'POST /api/v1/events/ev1/persons';
const GONE = refused({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'The English of the API.',
  validationErrors: null,
  code: PROFILE_NOT_LIVE_CODE,
  details: null,
});

let page: OpenedPage;
afterEach(() => page.unmount());

const inWindow = <T extends Element>(selector: string) =>
  document.body.querySelector<T>(`[role="dialog"] ${selector}`)!;
const press = async (testId: string) => {
  const button = document.body.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`)!;
  await act(async () => button.click());
  await page.settle();
};

describe.each(['en', 'fr'] as const)('a picked profile that is gone (%s)', (locale) => {
  it('says to pick again, in the window, and keeps what was typed', async () => {
    const t = createTranslator(getMessages(locale));
    page = await openEventPage(<PersonsPage />, READS, { [ADD_PERSON]: GONE }, { locale });
    await press('persons-add');
    const search = inWindow<HTMLInputElement>('input[type="search"]');
    act(() => type(search, 'Ana'));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await page.settle();
    act(() => {
      search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    // The pick fills the box with the name, and the box searches it.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await page.settle();
    const form = inWindow<HTMLButtonElement>('[data-testid="persons-add-submit"]').form!;
    await act(async () => form.requestSubmit());
    await page.settle();

    const sent = vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'POST');
    expect(sent?.[2]?.body).toMatchObject({ globalPersonId: 'g1' });
    expect(inWindow('[data-testid="person-given-name"]')).toMatchObject({ value: 'Ana' });
    const text = document.body.textContent ?? '';
    expect(text).toContain(t('admin.common.profileNotLive'));
    expect(text).not.toContain('The English of the API.');
  });
});

it('the words are the two languages’ own', () => {
  const words = (['en', 'fr'] as const).map((locale) =>
    createTranslator(getMessages(locale))('admin.common.profileNotLive'),
  );
  expect(words[0]).toMatch(/^This profile is no longer available/);
  expect(words[1]).toMatch(/^Ce profil n’est plus disponible/);
});
