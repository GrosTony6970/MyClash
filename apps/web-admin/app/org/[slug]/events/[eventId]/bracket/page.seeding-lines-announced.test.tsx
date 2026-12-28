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
 * level Fighters' question). Each is a status, as `PageAlert` draws a success: a reader hears it without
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

  it('names the Pool bouts left, each a link to its page (UX U8)', async () => {
    const bout = (n: number, status: string) => ({
      ...{ id: `m${n}`, roundCode: `LSW-P1-M${n}`, status, lice_id: null },
    });
    const statuses = ['completed', 'voided', 'running', ...Array<string>(7).fill('scheduled')];
    server.saved = { t1: { ...bracket('overall'), poolsCompleted: false } };
    server.pools = [{ matches: statuses.map((status, n) => bout(n, status)) }];
    await openPage();
    expect(container.textContent).toContain('Bouts left: 8.');
    const links = [...container.querySelectorAll('a[href*="/matches/"]')];
    expect(links.map((a) => a.textContent)).toEqual([2, 3, 4, 5, 6, 7].map((n) => `LSW-P1-M${n}`));
    expect(links[0]!.getAttribute('href')).toBe('/org/org/events/ev1/matches/m2');
    const more = [...container.querySelectorAll('a')].find(
      (a) => a.textContent === '+2 more on Pools',
    );
    expect(more!.getAttribute('href')).toBe('/org/org/events/ev1/pools?tournamentId=t1');
  });

  it('asks for no Pool bout once the Pools are over, and says the type in words', async () => {
    server.saved = { t1: bracket('overall') };
    server.pools = [{ matches: [{ id: 'm', roundCode: 'M', status: 'scheduled', lice_id: null }] }];
    await openPage();
    expect(container.textContent).not.toContain('Bouts left');
    expect(container.textContent).toContain('Single elimination');
    expect(container.textContent).not.toContain('single_elim');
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

  // Ana and Lea are 4th and 5th, level on every tie-break, for a bracket of 4 (operator, 2026-12-25).
  // The fill stops and asks; the alphabet gave Ana the seat, with a line that said so afterwards.
  it('the fill that stops on two level Fighters: Lea is picked, and it is pressed again', async () => {
    server.saved = { t1: bracket('overall') };
    const served = vi.mocked(apiRequest).getMockImplementation()!;
    const tie = {
      into: 'upper',
      part: 0,
      poolId: null,
      poolName: null,
      places: 1,
      entrantIds: ['reg-ana', 'reg-lea'],
      names: ['Ana', 'Lea'],
      clubs: [null, null],
    };
    const refused = {
      ok: false,
      kind: 'http',
      status: 409,
      detail: 'level',
      code: 'level_at_cut',
      details: { ties: [tie] },
      validationErrors: null,
    };
    const posts: Array<[string, unknown]> = [];
    vi.mocked(apiRequest).mockImplementation(async (base, path, init) => {
      if (init?.method !== 'POST') return served(base, path, init);
      const what = path.split('/').at(-1)!;
      posts.push([what, init.body]);
      const answered = posts.some(([each]) => each === 'level-picks');
      return (
        what === 'populate-bracket' && !answered
          ? refused
          : { ok: true, data: { source: 'pool-standings', warnings: [] } }
      ) as never;
    });
    await openPage();
    await fill();

    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).toContain('Who takes the last places?');
    const save = [...dialog.querySelectorAll('button')].find(
      (each) => each.textContent === 'Save and fill the bracket',
    )!;
    expect(save.disabled).toBe(true);
    const lea = [...dialog.querySelectorAll('label')].find((each) => each.textContent === 'Lea')!;
    await act(async () => lea.querySelector('input')!.click());
    await act(async () => save.click());

    expect(posts.map(([what]) => what)).toEqual([
      'populate-bracket',
      'level-picks',
      'populate-bracket',
    ]);
    expect(posts[1]![1]).toEqual({
      kind: 'seats',
      groups: [['reg-lea'], ['reg-ana']],
      poolId: null,
    });
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(lineSaying('Bracket populated from pool standings').getAttribute('role')).toBe('status');
  });
});
