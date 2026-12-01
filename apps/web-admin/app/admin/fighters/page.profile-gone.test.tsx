import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { PROFILE_NOT_LIVE_CODE } from '@myclash/types/profile-not-live';
import {
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import HemaRatingsAdminPage from '../hema-ratings/page';
import AdminFightersPage from './page';

/**
 * A super admin edits a profile that was erased, merged or deleted since his page was opened: the two
 * screens that save one say so in his language (a 404 whose English names the profile's id).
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
const GONE = refused({
  ok: false,
  kind: 'http',
  status: 404,
  detail: 'The English of the API.',
  validationErrors: null,
  code: PROFILE_NOT_LIVE_CODE,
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

const press = async (label: string) => {
  const target = [...document.querySelectorAll('button')].find((b) =>
    b.textContent?.startsWith(label),
  );
  await act(async () => target!.click());
  await page.settle();
};
const retype = async () => {
  const field = [...document.querySelectorAll('input')].find((i) => i.value === '1234')!;
  await act(async () => type(field, '5678'));
};

describe.each(['en', 'fr'] as const)('a stale page saves a profile that is gone (%s)', (locale) => {
  const t = createTranslator(getMessages(locale));
  const saysSo = () => {
    expect(page.writes()).toEqual([SAVE]);
    const text = document.body.textContent ?? '';
    expect(text).toContain(t('admin.globalProfiles.errors.notLive'));
    expect(text).not.toContain('The English of the API.');
  };

  it('the Global Profiles form', async () => {
    const reads = {
      '/api/v1/global-persons?q=': [PROFILE],
      '/api/v1/fighters/merge/audit-log': [],
    };
    page = await openEventPage(<AdminFightersPage />, reads, { [SAVE]: GONE }, { locale });
    // The list's search waits 250 ms after the last keystroke.
    await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
    await page.settle();
    await press(t('actions.edit'));
    await retype();
    await press(t('admin.globalProfiles.saveProfile'));
    saysSo();
  });

  it('the HEMA Ratings page', async () => {
    const reads = { '/api/v1/admin/hema-ratings/fighters': [TRACKED] };
    page = await openEventPage(<HemaRatingsAdminPage />, reads, { [SAVE]: GONE }, { locale });
    await press('1234');
    await retype();
    await press(t('admin.hemaRatings.save'));
    saysSo();
  });
});
