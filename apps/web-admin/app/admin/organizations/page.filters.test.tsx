import type { ReactNode } from 'react';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { ToastProvider } from '@myclash/ui';
import { I18nProvider } from '@/i18n/I18nProvider';
import AdminOrganizationsPage from './page';

/**
 * Review D1: the Organisations page kept its search box and its status filter in the
 * address, read back from it. This app renders pages on the server, so `router.replace` is a
 * round trip and the address moves only when it commits: the box went back to its old value
 * after each key, two filters written back to back overwrote each other, and any `status`
 * in the address was taken as it came.
 */

// One router for every render, as Next gives. Its `replace` records the address and never
// commits it: the address stays where it was, as during a slow round trip.
const NAVIGATION = vi.hoisted(() => {
  const replaced: string[] = [];
  return {
    search: new URLSearchParams(),
    replaced,
    router: { replace: (to: string) => replaced.push(to), push: () => undefined },
  };
});
vi.mock('next/navigation', () => ({
  useRouter: () => NAVIGATION.router,
  usePathname: () => '/admin/organizations',
  useSearchParams: () => NAVIGATION.search,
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

/** The organisation list reads the page made, in order. */
const reads: string[] = [];

let root: Root | null = null;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    reads.push(path);
    return { ok: true, status: 200, data: [] } as never;
  });
});
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  document.body.innerHTML = '';
  NAVIGATION.search = new URLSearchParams();
  NAVIGATION.replaced.length = 0;
  reads.length = 0;
  window.history.replaceState(null, '', '/');
});

/** Opens the page on the address `search`. */
async function open(search = '') {
  NAVIGATION.search = new URLSearchParams(search);
  window.history.replaceState(null, '', `/admin/organizations${search ? `?${search}` : ''}`);
  const container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <AdminOrganizationsPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
}

const searchBox = () =>
  document.body.querySelector<HTMLInputElement>('input[type="search"][aria-label]')!;
const statusSelect = () => document.body.querySelector<HTMLSelectElement>('select')!;

/** Puts `value` in the box as a keyboard would, through React's own change event. */
async function typeInto(field: HTMLInputElement, value: string) {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  await act(async () => {
    setValue.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('the filters of the Organisations page', () => {
  it('keeps every letter typed before the address has moved (slow wifi)', async () => {
    await open();
    const field = searchBox();
    for (const key of ['n', 'o', 'r', 'd']) {
      // A key adds to what the box shows NOW.
      await typeInto(field, field.value + key);
    }
    expect(field.value).toBe('nord');
    expect(NAVIGATION.replaced.at(-1)).toBe('/admin/organizations?q=nord');
    expect(reads.at(-1)).toContain('q=nord');
  });

  it('keeps the search when the status is changed right after it', async () => {
    await open();
    await typeInto(searchBox(), 'nord');
    await act(async () => {
      const select = statusSelect();
      select.value = 'suspended';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(NAVIGATION.replaced).toEqual([
      '/admin/organizations?q=nord',
      '/admin/organizations?q=nord&status=suspended',
    ]);
    expect(reads.at(-1)).toContain('q=nord');
    expect(reads.at(-1)).toContain('status=suspended');
  });

  it('opens on every status when the address names an unknown one', async () => {
    await open('status=bogus');
    expect(statusSelect().value).toBe('all');
    expect(reads.at(-1)).not.toContain('status=');
  });
});
