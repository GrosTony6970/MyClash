/**
 * The search for the owner of a new organisation (review of 2026-12-25). Ana has an account. The
 * search failed, the form said "no account matches", and the operator made her a second one.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { en } from '@myclash/i18n';
import {
  FAILED_READ,
  openEventPage,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import AdminOrganizationsPage from './page';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin/organizations',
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

const words = en.admin.organizations;
const search = (name: string) => `/api/v1/admin/users?q=${name}&perPage=10`;
const ANA = { users: [{ id: 'u1', email: 'ana@example.test', display_name: 'Ana Roux' }] };

let opened: OpenedPage | null = null;
afterEach(() => {
  opened?.unmount();
  opened = null;
});

const text = () => document.body.textContent ?? '';
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((found) => found.textContent === label);
async function press(label: string) {
  await act(async () => button(label)!.click());
  await opened!.settle();
}
/** The search waits a moment after the last key. */
async function debounce() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 250)));
  await opened!.settle();
}
async function typeOwner(name: string) {
  const box = document.querySelector<HTMLInputElement>(
    `input[placeholder="${words.create.ownerSearchPlaceholder}"]`,
  )!;
  await act(async () => type(box, name));
}
async function openSearch(reads: Record<string, unknown>) {
  opened = await openEventPage(<AdminOrganizationsPage />, {
    '/api/v1/admin/organizations?sortBy=created_at&order=desc': [],
    ...reads,
  });
  await press(words.create.open);
  await press(words.create.ownerMode.existing);
}

describe('the owner search of a new organisation', () => {
  it('that failed says so, never "no account matches", and Retry searches again', async () => {
    let down = true;
    await openSearch({ [search('ana')]: () => (down ? FAILED_READ : ANA) });
    await typeOwner('ana');
    await debounce();
    expect(text()).toContain(words.detail.accountSearchFailed);
    expect(text()).not.toContain(words.detail.noAccountMatches);

    down = false;
    await press('Retry');
    await debounce();
    expect(text()).toContain('ana@example.test');
    expect(button('Retry')).toBeUndefined();
  });

  it('that found nobody says so', async () => {
    await openSearch({ [search('zoe')]: { users: [] } });
    await typeOwner('zoe');
    await debounce();
    expect(text()).toContain(words.detail.noAccountMatches);
  });

  it('given up for a longer name says nothing of its own', async () => {
    let answerFirst: (value: unknown) => void = () => undefined;
    await openSearch({
      [search('an')]: () => new Promise((resolve) => (answerFirst = resolve)),
      [search('ana')]: ANA,
    });
    await typeOwner('an');
    await debounce();
    await typeOwner('ana');
    await act(async () => answerFirst(ANA));
    expect(text()).toContain(words.detail.accountSearchLoading);
    expect(text()).not.toContain(words.detail.noAccountMatches);

    await debounce();
    expect(text()).toContain('ana@example.test');
  });
});
