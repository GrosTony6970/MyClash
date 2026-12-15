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
 * The bracket page's seeding lines are announced to a screen reader (slice 10, S10 review Minor 1).
 * Each line appears on its own, after a read or a click: the places a fill left empty, the drift
 * headline, the "Pools have not finished" notice, and the fill's own answer (its success and its
 * tied-at-cut warning). Each is a status, as `PageAlert` draws a success: a reader hears it without
 * moving there.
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

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function openPage() {
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <BracketPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

/** The one element whose own words are `text`. */
function lineSaying(text: string): Element {
  const found = [...container.querySelectorAll('p, span')].filter((el) => el.textContent === text);
  if (found.length !== 1) throw new Error(`${found.length} lines say "${text}"`);
  return found[0]!;
}

/** "Auto-populate bracket", pressed. */
async function fill() {
  const button = [...container.querySelectorAll('button')].find(
    (b) => b.textContent === 'Auto-populate bracket',
  )!;
  await act(async () => button.click());
  await settle();
}

describe("the bracket page's seeding lines are statuses (S10 review Minor 1)", () => {
  it('the places a fill left empty', async () => {
    server.saved = { t1: bracket('overall', { emptySeats: 2 }) };
    await openPage();
    const line = container.querySelector('[data-testid="places-empty"]')!;
    expect(line.getAttribute('role')).toBe('status');
  });

  it('the drift headline: the seeding no longer matches the standings', async () => {
    const stale = {
      state: 'stale',
      source: 'pool-standings',
      changedSlotIds: ['s1'],
      blockingMatchIds: [],
    };
    server.saved = {
      t1: { ...bracket('overall'), seedingDrift: stale } as ReturnType<typeof bracket>,
    };
    await openPage();
    const headline = lineSaying(
      '⚠ One first-round place no longer matches the standings this bracket was seeded from.',
    );
    expect(headline.getAttribute('role')).toBe('status');
  });

  it('the notice that the Pools have not finished', async () => {
    server.saved = { t1: { ...bracket('overall'), poolsCompleted: false } };
    await openPage();
    expect(lineSaying('⚠ Pools have not finished yet').getAttribute('role')).toBe('status');
  });

  // The API could not read the standings (0313): not known, never "finished".
  it('the notice that the Pools could not be checked', async () => {
    server.saved = {
      t1: { ...bracket('overall'), poolsCompleted: null } as unknown as ReturnType<typeof bracket>,
    };
    await openPage();
    const line = lineSaying(
      '⚠ We could not check whether the Pools are finished. Reload the page before you fill the bracket.',
    );
    expect(line.getAttribute('role')).toBe('status');
  });

  it("the fill's success", async () => {
    server.saved = { t1: bracket('overall') };
    await openPage();
    await fill();
    expect(lineSaying('Bracket populated from pool standings').getAttribute('role')).toBe('status');
  });

  it("the fill's warning: fighters tied at the cut", async () => {
    server.saved = { t1: bracket('overall') };
    const served = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
      path.endsWith('/populate-bracket')
        ? ({
            ok: true,
            data: {
              source: 'pool-standings',
              warnings: [{ code: 'tied-at-cut', fighters: ['Ana', 'Lea'], ranks: [4, 5] }],
            },
          } as never)
        : served(base, path, init),
    );
    await openPage();
    await fill();
    const warning = lineSaying(
      'Tied on every configured tiebreak: Ana, Lea. Which of them qualified was arbitrary — extend the tiebreak chain or run a barrage if that matters.',
    );
    expect(warning.getAttribute('role')).toBe('status');
  });
});
