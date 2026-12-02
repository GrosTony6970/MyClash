import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { MERGE_CLASH_CODE } from '@myclash/types/merge-clash';
import { MERGE_TARGET_GONE_CODE } from '@myclash/types/merge-target-gone';
import {
  openEventPage,
  refused,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import AdminFightersPage from './page';

/**
 * A merge, or its revert, that another row stops (a 23505 in the database function): the super admin
 * reads our sentence, in his language. It was a 500, "Merge failed.", with no reason.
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

const refusedWith = (status: number, code: string) =>
  refused({
    ok: false,
    kind: 'http',
    status,
    detail: 'The English of the API.',
    validationErrors: null,
    code,
    details: null,
  });
const CLASH = refusedWith(409, MERGE_CLASH_CODE);
const MERGE = 'POST /api/v1/fighters/merge';
const REVERT = 'POST /api/v1/fighters/merge/audit-1/revert';
const fighter = (id: string, name: string) => ({
  id,
  slug: id,
  display_name: name,
  given_name: name,
  family_name: 'Roux',
});
const AUDIT = {
  id: 'audit-1',
  entity_id: 'gp-1',
  created_at: new Date().toISOString(),
  payload_json: { source: { id: 'gp-1', display_name: 'Lea' }, target: { id: 'gp-2' } },
};

let page: OpenedPage;
afterEach(() => page.unmount());

const text = () => document.body.textContent ?? '';
const press = async (label: string, place = 0) => {
  const found = [...document.querySelectorAll('button')].filter((b) => b.textContent === label);
  await act(async () => found[place]!.click());
  await page.settle();
};

async function openMergeTab(locale: 'en' | 'fr', answer = CLASH) {
  const t = createTranslator(getMessages(locale));
  page = await openEventPage(
    <AdminFightersPage />,
    {
      '/api/v1/global-persons?q=': [],
      '/api/v1/fighters/merge/audit-log': [AUDIT],
      '/api/v1/fighters?q=roux': [fighter('gp-1', 'Lea'), fighter('gp-2', 'Léa')],
    },
    { [MERGE]: answer, [REVERT]: answer },
    { locale },
  );
  await act(async () => new Promise((resolve) => setTimeout(resolve, 300)));
  await press(t('admin.globalProfiles.tabs.merge'));
  return t;
}

const saysWhy = (t: Awaited<ReturnType<typeof openMergeTab>>) => {
  expect(text()).toContain(t('admin.globalProfiles.merge.clash'));
  expect(text()).not.toContain('The English of the API.');
};

describe.each(['en', 'fr'] as const)('a merge another row stops (%s)', (locale) => {
  const mergeLeaIntoLea = async (t: Awaited<ReturnType<typeof openMergeTab>>) => {
    const fieldNamed = (name: string) =>
      document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
    const search = [...document.querySelectorAll('input')].find(
      (i) => i.placeholder === t('admin.globalProfiles.merge.searchPlaceholder'),
    )!;
    await act(async () => type(search, 'roux'));
    await press(t('admin.globalProfiles.merge.searchAction'));
    await press(t('admin.globalProfiles.merge.markSource'), 0);
    await press(t('admin.globalProfiles.merge.markTarget'), 1);
    await act(async () => type(fieldNamed(t('admin.fieldNames.mergeConfirmation')), 'Lea'));
    await press(t('admin.globalProfiles.merge.mergeAction'));
  };

  it('says why, on the merge', async () => {
    const t = await openMergeTab(locale);
    await mergeLeaIntoLea(t);

    expect(page.writes()).toEqual([MERGE]);
    saysWhy(t);
  });

  // Closing review E-M4: Léa's owner erased her account since the page listed her profile.
  it('says the profile to keep is gone, in the reader’s language, not the database’s', async () => {
    const t = await openMergeTab(locale, refusedWith(400, MERGE_TARGET_GONE_CODE));
    await mergeLeaIntoLea(t);

    expect(page.writes()).toEqual([MERGE]);
    expect(text()).toContain(t('admin.globalProfiles.merge.targetGone'));
    expect(text()).not.toContain('The English of the API.');
  });

  it('says why, on the revert', async () => {
    const t = await openMergeTab(locale);
    await press(t('admin.globalProfiles.merge.revert'));
    await press(t('actions.confirm'));

    expect(page.writes()).toEqual([REVERT]);
    saysWhy(t);
  });
});
