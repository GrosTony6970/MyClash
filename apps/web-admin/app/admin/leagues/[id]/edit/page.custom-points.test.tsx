import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import EditLeaguePage from './page';

/**
 * Finding E2, ruled: the FFAMHE table 16, 13, 11, 10 … is the true one. The French League scores
 * with the built-in FFAMHE system; its admin switches it to "Custom" to change one rank. The editor
 * opened on 16, 15, 14 … 1; it now opens on the table the engine scores with.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ id: 'lg-fr' }),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('./LeagueFreshnessBadge', () => ({ LeagueFreshnessBadge: () => null }));
vi.mock('./RecomputePreflight', () => ({ RecomputePreflight: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const LEAGUE = {
  id: 'lg-fr',
  slug: 'french-league',
  name: 'French League',
  description: null,
  season_year: 2026,
  status: 'draft',
  public_visibility: false,
  logo_url: null,
  scoring_system: 'ffamhe_tf_2026',
  scoring_config: null,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  // Every other read of the page (events, roles, links, groups, scoring systems) is empty.
  vi.mocked(apiRequest).mockImplementation(
    async (_base, path) =>
      ({
        ok: true,
        data: path === '/api/v1/admin/leagues?scope=platform' ? [LEAGUE] : [],
      }) as never,
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

describe("an edited League's custom points", () => {
  it('open on the FFAMHE table the engine scores with', async () => {
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <ToastProvider>
            <EditLeaguePage />
          </ToastProvider>
        </I18nProvider>,
      );
    });
    await settle();
    const system = [...container.querySelectorAll('select')].find((s) =>
      [...s.options].some((o) => o.value === 'custom'),
    )!;
    await act(async () => {
      system.value = 'custom';
      system.dispatchEvent(new Event('change', { bubbles: true }));
    });

    const grid = [...container.querySelectorAll('p')].find(
      (p) => p.textContent === 'Points by rank',
    )!.nextElementSibling!;
    const points = [...grid.querySelectorAll<HTMLInputElement>('input[type="number"]')].map(
      (input) => Number(input.value),
    );
    expect(points).toEqual([16, 13, 11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1, 1, 1]);
  });
});
