import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';
import { poolsRead } from './pools-read.fixtures';

/**
 * "Generate Pools" taken, but the follow of the out entrants failed after the write (slice 9,
 * Call 27): the API answers 201 with `outFollowFailed: true`. The Pools stand, so the page shows
 * them, and says on every tab what was not done: a taken Generate opens the Matches tab, where a
 * line kept inside the Configure tab would never be seen. A seat edit taken says it the same way.
 */

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  useSearchParams: () => new URLSearchParams(),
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
vi.mock('./_tabs/MatchesTab', () => ({
  MatchesTab: () => <div data-testid="matches-tab" />,
}));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const GENERATE = '/api/v1/tournaments/t1/generate-pools';
const POOLS = '/api/v1/tournaments/t1/pools';
/** A seat edit's path: a seat taken out of (or put in) a Pool. */
const SEAT_EDIT = /^\/api\/v1\/pools\/[^/]+\/members/;
const taken = (outFollowFailed: boolean) => ({
  ok: true,
  data: { phaseId: 'phase-1', poolCount: 1, totalMatches: 3, outFollowFailed },
});
const LINE = {
  en: 'Saved, but the unfought Pool bouts of an entrant who is out were not all forfeited. Bring that entrant back, then take them out again.',
  fr: "Enregistré, mais les combats de poule non disputés d'un participant sorti n'ont pas tous été déclarés forfaits. Réintégrez ce participant, puis sortez-le à nouveau.",
};
const GENERATE_BUTTON = { en: 'Generate empty pools', fr: 'Générer des poules vides' };

/** Each path the page asked, in order. */
let asked: string[];

/** A Fighter's seat in Pool 1. */
const seat = (name: string, seed: number) => ({
  sideId: `side-${name}`,
  kind: 'individual',
  registrationId: null,
  name,
  personName: null,
  clubLabel: null,
  colour: null,
  logoUrl: null,
  hemaWeightedRating: null,
  seed,
});

/**
 * Answers the page's reads; the generate calls and the seat edits are answered from `answers`, in
 * order. Pool 1 holds `members` (none: no Pool).
 */
function serve(answers: unknown[], members: Array<ReturnType<typeof seat>> = []) {
  asked = [];
  const pools = members.length > 0 ? [{ id: 'p1', name: 'Pool 1', members }] : [];
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    asked.push(path);
    // The instructors nobody can check (rule 8), on the bouts tab.
    if (path.endsWith('/referee-crew-conflicts')) {
      return { ok: true, data: { uncheckedInstructors: [] } } as never;
    }
    if (path === '/api/v1/events/ev1/tournaments') {
      return { ok: true, data: [{ id: 't1', name: 'Longsword' }] };
    }
    if (path === POOLS) return { ok: true, data: poolsRead('phase-1', pools) };
    if (path === '/api/v1/tournaments/t1/unassigned-fighters') return { ok: true, data: [] };
    if (path === '/api/v1/tournaments/t1/conflict-check') {
      return { ok: true, data: { conflicts: [] } };
    }
    if (path === GENERATE || SEAT_EDIT.test(path)) return answers.shift() as never;
    throw new Error(`unexpected request ${path}`);
  });
}

async function settle() {
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.mocked(apiRequest).mockReset();
  // A generation that lands opens the matches tab by the hash, and the hash outlives a test.
  window.location.hash = '#configure';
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
          <PoolsPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

async function generate(locale: 'en' | 'fr' = 'en') {
  const button = [...document.body.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === GENERATE_BUTTON[locale],
  );
  expect(button, 'no Generate button').toBeDefined();
  await act(async () => button!.click());
  await settle();
}

/** The tab switch a taken Generate makes has settled: the Matches tab shows its own content. */
function onMatchesTab() {
  expect(window.location.hash).toBe('#matches');
  expect(document.querySelector('[data-testid="matches-tab"]')).not.toBeNull();
}

const page = () => document.body.textContent ?? '';
const poolReads = () => asked.filter((path) => path === POOLS).length;

describe('Pools page: a Generate whose follow of the out entrants failed (Call 27)', () => {
  it('says so on the Matches tab the Generate opens, and shows the Pools re-read', async () => {
    serve([taken(true)]);
    await openPage();
    const before = poolReads();

    await generate();

    onMatchesTab();
    expect(page()).toContain(LINE.en);
    expect(poolReads()).toBe(before + 1);
  });

  it('in French too', async () => {
    serve([taken(true)]);
    await openPage('fr');

    await generate('fr');

    onMatchesTab();
    expect(page()).toContain(LINE.fr);
  });

  it('a follow that did not fail: no line on the Matches tab', async () => {
    serve([taken(false)]);
    await openPage();

    await generate();

    onMatchesTab();
    expect(page()).not.toContain(LINE.en);
  });

  it('a Tournament switch clears a shown line: it said what was not done in the other one', async () => {
    serve([taken(true)]);
    // A second Tournament, Sabre: its reads answered as Longsword's, but asked by its own path.
    const served = vi.mocked(apiRequest).getMockImplementation()!;
    vi.mocked(apiRequest).mockImplementation(async (base, path, ...rest) => {
      if (path === '/api/v1/events/ev1/tournaments') {
        return {
          ok: true,
          data: [
            { id: 't1', name: 'Longsword' },
            { id: 't2', name: 'Sabre' },
          ],
        } as never;
      }
      return served(base, path.replace('/tournaments/t2/', '/tournaments/t1/'), ...rest);
    });
    await openPage();
    await generate();
    expect(page()).toContain(LINE.en);

    const sabre = [...document.body.querySelectorAll('button')].find(
      (candidate) => candidate.textContent?.trim() === 'Sabre',
    );
    await act(async () => sabre!.click());
    await settle();

    expect(page()).not.toContain(LINE.en);
  });

  it('the next Generate, taken with no failure, clears a shown line', async () => {
    serve([taken(true), taken(false)]);
    await openPage();
    await generate();
    expect(page()).toContain(LINE.en);

    await act(async () => {
      window.location.hash = '#configure';
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    await settle();
    expect(page()).toContain(LINE.en);
    await generate();

    onMatchesTab();
    expect(page()).not.toContain(LINE.en);
  });
});

describe('Pools page: a seat edit whose follow of the out entrants failed (Call 27)', () => {
  const REMOVE = (name: string) => `/api/v1/pools/p1/members/side-${name}`;
  const removed = (name: string, outFollowFailed: boolean) => ({
    ok: true,
    data: { poolId: 'p1', entrantId: `side-${name}`, outFollowFailed },
  });
  /** Marc takes `name` out of Pool 1 with the button on its seat. */
  async function takeOut(name: string) {
    const chip = [...container.querySelectorAll('[draggable]')].find((el) =>
      el.textContent?.includes(name),
    );
    expect(chip, `no seat of ${name}`).toBeDefined();
    await act(async () => chip!.querySelector('button')!.click());
    await settle();
  }
  const seatEdits = () => asked.filter((path) => SEAT_EDIT.test(path));

  it('says so after the Pools re-read, and does not send the edit again', async () => {
    serve([removed('Ada', true)], [seat('Ada', 1), seat('Ben', 2), seat('Cleo', 3)]);
    await openPage();
    const before = poolReads();

    await takeOut('Ada');

    expect(poolReads()).toBe(before + 1);
    expect(page()).toContain(LINE.en);
    // The edit was taken: a half-done edit is sent again, this one is not.
    expect(seatEdits()).toEqual([REMOVE('Ada')]);
  });

  it('the next seat edit, taken with no failure, clears it', async () => {
    serve(
      [removed('Ada', true), removed('Ben', false)],
      [seat('Ada', 1), seat('Ben', 2), seat('Cleo', 3)],
    );
    await openPage();
    await takeOut('Ada');
    expect(page()).toContain(LINE.en);

    await takeOut('Ben');

    expect(seatEdits()).toEqual([REMOVE('Ada'), REMOVE('Ben')]);
    expect(page()).not.toContain(LINE.en);
  });
});
