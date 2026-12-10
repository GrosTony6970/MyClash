import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import {
  openEventPage,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import AdminFightersPage from './page';

/**
 * The super admin's merge card words a profile's gender (slice 7b, ruling 1325). It printed the
 * stored text: after 0305 that is `woman`, an English code word on a French screen (hard rule 6).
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

const fighter = (id: string, name: string, gender: string | null) => ({
  id,
  slug: id,
  display_name: name,
  given_name: name,
  family_name: 'Roux',
  gender_category: gender,
});

let page: OpenedPage;
afterEach(() => page.unmount());

const press = async (label: string, place = 0) => {
  const found = [...document.querySelectorAll('button')].filter((b) => b.textContent === label);
  await act(async () => found[place]!.click());
  await page.settle();
};

/** Zoé's card (a woman) and Hugo's (no gender), side by side on the merge tab, in French. */
async function openCards() {
  const t = createTranslator(getMessages('fr'));
  page = await openEventPage(
    <AdminFightersPage />,
    {
      '/api/v1/global-persons?q=': [],
      '/api/v1/fighters/merge/audit-log': [],
      '/api/v1/fighters?q=roux': [fighter('gp-1', 'Zoé', 'woman'), fighter('gp-2', 'Hugo', null)],
    },
    {},
    { locale: 'fr' },
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await press(t('admin.globalProfiles.tabs.merge'));
  const search = [...document.querySelectorAll('input')].find(
    (i) => i.placeholder === t('admin.globalProfiles.merge.searchPlaceholder'),
  )!;
  await act(async () => type(search, 'roux'));
  await press(t('admin.globalProfiles.merge.searchAction'));
  await press(t('admin.globalProfiles.merge.markSource'), 0);
  await press(t('admin.globalProfiles.merge.markTarget'), 1);
  return t;
}

/** The value beside each card's "gender" term, in card order. */
const genderValues = (term: string) =>
  [...document.querySelectorAll('dt')]
    .filter((dt) => dt.textContent === term)
    .map((dt) => dt.nextElementSibling?.textContent);

describe('the merge card, in French', () => {
  it('says « Femme » for a woman and "-" for no gender, never the stored word', async () => {
    const t = await openCards();
    expect(genderValues(t('admin.globalProfiles.merge.cardGenderCategory'))).toEqual([
      'Femme',
      '-',
    ]);
    expect(document.body.textContent).not.toContain('woman');
  });
});
