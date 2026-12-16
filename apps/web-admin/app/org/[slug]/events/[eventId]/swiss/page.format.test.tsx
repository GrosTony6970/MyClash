import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { I18nProvider } from '@/i18n/I18nProvider';
import SwissPage from './page';

/**
 * The Swiss page offers the Tournaments whose format has Swiss (S3, Task 10): Marie's Rapier is
 * "Swiss, then single elimination"; her Longsword, with no format stored, is Pools then single
 * elimination and is not offered. The tabs are not under test.
 */

/** The page's address: a case that follows a link sets it. */
const ADDRESS = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(ADDRESS.query),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'running' }] }),
}));
vi.mock('./useSwissAdmin', () => ({
  useSwissAdmin: () => ({ view: null, loading: false, error: null, reload: async () => {} }),
}));
/** Whether the Configure tab was drawn (its buttons are its own). */
let configured = false;
vi.mock('./_tabs/ConfigureTab', () => ({
  ConfigureTab: () => {
    configured = true;
    return null;
  },
}));
vi.mock('./_tabs/RoundsTab', () => ({ RoundsTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  ADDRESS.query = '';
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    if (path === '/api/v1/events/ev1/tournaments') {
      return {
        ok: true,
        data: [
          { id: 't1', name: 'Longsword', format_json: null },
          { id: 't2', name: 'Rapier', format_json: withCard(DEFAULT_FORMAT, 'swiss-single') },
        ],
      } as never;
    }
    throw new Error(`unexpected request ${path}`);
  });
  configured = false;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

// Ruling 67: a link to a Tournament without Swiss opens it and says so; Configure is not offered.
describe('the Swiss page, by a link to a Tournament without Swiss', () => {
  it('says its format has none, with the Format tab', async () => {
    ADDRESS.query = 'tournamentId=t1';
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <SwissPage />
        </I18nProvider>,
      );
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    expect(container.textContent).toContain(
      "This tournament's format has no Swiss phase. Add it to the format first.",
    );
    const link = [...container.querySelectorAll('a')].find((a) =>
      a.getAttribute('href')?.endsWith('#format'),
    );
    expect(link?.getAttribute('href')).toBe('/org/org/events/ev1/tournaments/t1/settings#format');
    expect(configured).toBe(false);
  });
});

describe('the Swiss page offers the Tournaments with Swiss', () => {
  it('leaves out a Tournament whose format has none', async () => {
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <SwissPage />
        </I18nProvider>,
      );
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
    const names = [...container.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(names).toContain('Rapier');
    expect(names).not.toContain('Longsword');
  });
});
