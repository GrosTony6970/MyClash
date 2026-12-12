import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { bracket, serve, server } from './page.populate-choice.fixtures';

/**
 * The bracket page says how many first-round places hold nobody (slice 10 Call 12; rulings 1387,
 * 1395). A fill by Pool place or overall rank seats only the entrants the Pools rank, so a bracket
 * with more places than ranked entrants keeps its last places empty, and their bouts wait. The
 * bracket read counts them (`emptySeats`) once a fill has run; the page draws one warning line
 * from that read, so the automatic re-fill's count shows too. No notice is sent: the page is the
 * only place that says it (1395).
 */

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
  useSearchParams: () => new URLSearchParams('tournamentId=t1'),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'draft' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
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
  serve();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(locale: 'en' | 'fr' = 'en') {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <BracketPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const lines = () => container.querySelectorAll('[data-testid="places-empty"]');

describe('the bracket page says how many first-round places hold nobody (1395)', () => {
  it('two places empty: one line that says 2, in English', async () => {
    server.saved = { t1: bracket('overall', { emptySeats: 2 }) };
    await openPage();
    // Base: no line; the read's count was not drawn.
    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.textContent).toBe(
      '⚠ First-round places that hold nobody: 2. Their bouts wait until someone is placed there by hand.',
    );
  });

  it('two places empty: the same line in French', async () => {
    server.saved = { t1: bracket('by-pool-place', { emptySeats: 2 }) };
    await openPage('fr');
    expect(lines()).toHaveLength(1);
    expect(lines()[0]!.textContent).toBe(
      "⚠ Places du 1er tour sans personne : 2. Leurs matchs attendent que quelqu'un y soit placé à la main.",
    );
  });

  it.each([
    ['none empty', { emptySeats: 0 }],
    ['no count in the read', {}],
  ])('%s: no line', async (_, more) => {
    server.saved = { t1: bracket('overall', more) };
    await openPage();
    // The page drew the bracket: its fill choice is there.
    expect(container.textContent).toContain('Auto-populate bracket');
    expect(lines()).toHaveLength(0);
  });
});
