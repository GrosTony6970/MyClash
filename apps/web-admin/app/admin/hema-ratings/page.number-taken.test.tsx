import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { HEMA_RATINGS_ID_TAKEN_CODE } from '@myclash/types/hema-ratings-id-taken';
import {
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import AdminFightersPage from '../fighters/page';
import HemaRatingsAdminPage from './page';

/**
 * One live profile holds a HEMA Ratings number (operator ruling 1270). The two screens where a super
 * admin writes one say so when another profile has it, with the merge, and let him clear it: that is
 * how a number moves. The HEMA Ratings page sent its edit to a route that does not exist; the profile
 * form left an emptied number out, so the server kept it.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin',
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

const SAVE = 'PATCH /api/v1/global-persons/gp-lea';
const TAKEN = refused({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'This HEMA Ratings number is already on another profile. Write to a super admin.',
  validationErrors: null,
  code: HEMA_RATINGS_ID_TAKEN_CODE,
  details: null,
});
const TRACKED = {
  globalPersonId: 'gp-lea',
  slug: 'lea',
  displayName: 'Léa Roux',
  givenName: 'Léa',
  familyName: 'Roux',
  clubName: null,
  photoUrl: null,
  hemaRatingsId: '1234',
  syncedAt: null,
  ratings: [],
  lastCompeted: null,
  profileMissing: false,
};
const PROFILE = {
  id: 'gp-lea',
  slug: 'lea',
  display_name: 'Léa Roux',
  given_name: 'Léa',
  family_name: 'Roux',
  club_id: null,
  clubs: null,
  hema_ratings_id: '1234',
  email: null,
  date_of_birth: null,
  is_fighter: true,
};

let page: OpenedPage;
afterEach(() => page.unmount());

const text = () => document.body.textContent ?? '';
const sentNumber = () => {
  const save = vi.mocked(apiRequest).mock.calls.find(([, , init]) => init?.method === 'PATCH');
  return (save?.[2]?.body as { hemaRatingsId?: unknown } | undefined)?.hemaRatingsId;
};
const press = async (label: string) => {
  const target = [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith(label),
  );
  await act(async () => target!.click());
  await page.settle();
};

async function editTracked(locale: 'en' | 'fr', number: string, answer: unknown) {
  const t = createTranslator(getMessages(locale));
  page = await openEventPage(
    <HemaRatingsAdminPage />,
    { '/api/v1/admin/hema-ratings/fighters': [TRACKED] },
    { [SAVE]: answer },
    { locale },
  );
  await press('1234');
  const field = [...document.querySelectorAll('input')].find((i) => i.value === '1234')!;
  await act(async () => type(field, number));
  await press(t('admin.hemaRatings.save'));
  return t;
}

async function editProfile(number: string, answer: unknown) {
  page = await openEventPage(
    <AdminFightersPage />,
    {
      '/api/v1/global-persons?q=': [PROFILE],
      '/api/v1/fighters/merge/audit-log': [],
    },
    { [SAVE]: answer },
  );
  // The list's search waits 250 ms after the last keystroke.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await page.settle();
  await press('Edit');
  const field = [...document.querySelectorAll('input')].find((i) => i.value === '1234')!;
  await act(async () => type(field, number));
  await press('Save profile');
}

describe('the HEMA Ratings page', () => {
  it.each(['en', 'fr'] as const)('says who has the number, with the merge (%s)', async (locale) => {
    const t = await editTracked(locale, '5678', TAKEN);

    expect(sentNumber()).toBe('5678');
    expect(text()).toContain(t('admin.globalProfiles.errors.hemaRatingsIdTaken'));
    expect(text()).not.toContain('Write to a super admin');
  });

  it('clears the number', async () => {
    await editTracked('en', '', null);

    expect(page.writes()).toEqual([SAVE]);
    expect(sentNumber()).toBeNull();
  });
});

describe('the Global Profiles form', () => {
  it('says who has the number, with the merge', async () => {
    await editProfile('5678', TAKEN);

    expect(sentNumber()).toBe('5678');
    expect(text()).toContain('This HEMA Ratings number is already on another profile. If they are');
  });

  it('clears the number', async () => {
    await editProfile('', null);

    expect(page.writes()).toEqual([SAVE]);
    expect(sentNumber()).toBeNull();
  });
});
