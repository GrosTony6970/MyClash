import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import NewLeaguePage from './page';

/**
 * Finding E2, ruled: the FFAMHE table 16, 13, 11, 10 … is the true one. A League admin picks
 * "Custom" to change one rank; the editor opened on 16, 15, 14 … 1, so a save gave 15 points for
 * 2nd place where the built-in FFAMHE system gives 13. The editor now opens on the engine's table.
 */
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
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

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockResolvedValue({ ok: true, data: [] } as never);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("the new League's custom points", () => {
  it('open on the FFAMHE table the engine scores with', async () => {
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <ToastProvider>
            <NewLeaguePage />
          </ToastProvider>
        </I18nProvider>,
      );
    });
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
