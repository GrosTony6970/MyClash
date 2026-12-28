/** "Refresh" on the accounts page read the list again from nothing: the search and the page were lost. */
import { act } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  openEventPage,
  type,
  type OpenedPage,
} from '../../org/[slug]/events/[eventId]/archived-page.fixtures';
import AccountsPage from './page';

vi.mock('next/navigation', () => ({
  useParams: () => ({}),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/admin/users',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let opened: OpenedPage | null = null;
afterEach(() => opened?.unmount());

it('keeps the search, and reads the same accounts again', async () => {
  const LIST = '/api/v1/admin/users?scope=platform&page=1&perPage=50';
  const ana = { id: 'u1', email: 'ana@example.test' };
  const searched = vi.fn(() => ({ users: [ana], total: 1 }));
  opened = await openEventPage(<AccountsPage />, {
    [LIST]: { users: [ana, { id: 'u2', email: 'zoe@example.test' }], total: 2 },
    [`${LIST}&q=ana`]: searched,
  });
  const box = () => document.querySelector<HTMLInputElement>('input[placeholder]')!;
  await act(async () => type(box(), 'ana'));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 350)));
  expect(searched).toHaveBeenCalledTimes(1);

  const refresh = [...document.querySelectorAll('button')].find((b) => b.textContent === 'Refresh');
  await act(async () => refresh!.click());
  await opened.settle();
  expect(box().value).toBe('ana');
  expect(searched).toHaveBeenCalledTimes(2);
});
