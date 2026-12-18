import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import type { PoolSeat } from '@myclash/types/pool-standings';
import { en } from '@myclash/i18n';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';
import { poolsRead } from './pools-read.fixtures';

// The whole Pools page renders in each case: alone a case takes well under a second, but with
// every workspace's tests running at once the first one passed the default 5 s (the operator,
// 2026-12-18: "increase time for the test"). This file only.
vi.setConfig({ testTimeout: 20_000 });

/**
 * The Pools page follows the Tournament's format (S3, Task 9). Marie's Longsword starts its Pools
 * from 6 (the format's pool size); her Rapier has none and starts from the page's 8. A Tournament
 * whose format has no Pools is refused, in words, with the Format tab to add them: the refusal is
 * no "Pools exist, overwrite them?".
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
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const TOURNAMENTS = [
  { id: 't1', name: 'Longsword', format_json: { ...DEFAULT_FORMAT, poolSize: 6 } },
  { id: 't2', name: 'Rapier', format_json: null },
  // Swiss, then single elimination: no Pools, so no place in this page's picker (S3, Task 10).
  { id: 't3', name: 'Sabre', format_json: withCard(DEFAULT_FORMAT, 'swiss-single') },
  // A stored format that is no format (ruling 69): it fails its own page, not the others.
  { id: 't4', name: 'Épée', format_json: { poolRounds: 9 } },
];
/** Two Fighters waiting for a Pool: Generate is offered. */
const WAITING: PoolSeat[] = ['Ada', 'Ben'].map((name, at) => ({
  sideId: `r${at}`,
  kind: 'individual',
  registrationId: `r${at}`,
  name,
  personName: name,
  clubLabel: null,
  colour: null,
  logoUrl: null,
  hemaWeightedRating: null,
}));
const refusal = (details: Record<string, unknown>) => ({
  ok: false,
  kind: 'http',
  status: 409,
  detail: 'An English sentence from the API.',
  code: 'CONFLICT',
  details,
  validationErrors: null,
});

/** The generations the page sent: their path and body. */
let sent: Array<{ path: string; body: unknown }>;

/** Two individual Tournaments; every write is answered with `answer`. */
function serve(answer: unknown) {
  sent = [];
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      if (init?.method) {
        sent.push({ path, body: init.body });
        return answer as never;
      }
      if (path === '/api/v1/events/ev1/tournaments') return { ok: true, data: TOURNAMENTS };
      if (/^\/api\/v1\/tournaments\/t\d\/pools$/.test(path)) {
        return { ok: true, data: poolsRead(null, []) };
      }
      if (/unassigned-fighters$/.test(path)) return { ok: true, data: WAITING };
      if (/conflict-check$/.test(path)) return { ok: true, data: { conflicts: [] } };
      throw new Error(`unexpected request ${path}`);
    },
  );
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
  window.location.hash = '';
  ADDRESS.query = '';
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

const page = () => document.body.textContent ?? '';
async function tap(label: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}
const formatLink = () =>
  [...container.querySelectorAll('a')].find((a) => a.getAttribute('href')?.endsWith('#format'));

describe('the Pools page offers the Tournaments with Pools', () => {
  it('leaves out a Tournament whose format has none', async () => {
    serve({ ok: false, kind: 'network' });
    await openPage();
    const names = [...container.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(names).toContain('Rapier');
    expect(names).not.toContain('Sabre');
  });
});

// Ruling 67: a link to a Tournament without Pools opens it, says so, and offers no Generate.
describe('the Pools page, by a link to a Tournament without Pools', () => {
  it('says its format has none, with the Format tab, and offers no Generate', async () => {
    ADDRESS.query = 'tournamentId=t3';
    serve({ ok: false, kind: 'network' });
    await openPage();
    expect(page()).toContain(
      "This tournament's format has no Pools. Add them to the format first.",
    );
    expect(formatLink()?.getAttribute('href')).toBe(
      '/org/org/events/ev1/tournaments/t3/settings#format',
    );
    const names = [...container.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(names).not.toContain('Generate pools');
    expect(names).not.toContain('Sabre');
  });
});

// Ruling 69: one damaged stored format fails its own Tournament, never the page.
describe('the Pools page, on a Tournament whose stored format is damaged', () => {
  it.each([
    ['en', 'The stored format of “Épée” cannot be read, so this page offers nothing for it.'],
    ['fr', 'Le format enregistré de « Épée » est illisible'],
  ] as const)(
    'names it, links its Format tab, and offers no Generate (%s)',
    async (locale, words) => {
      ADDRESS.query = 'tournamentId=t4';
      serve({ ok: false, kind: 'network' });
      await openPage(locale);
      expect(page()).toContain(words);
      expect(formatLink()?.getAttribute('href')).toBe(
        '/org/org/events/ev1/tournaments/t4/settings#format',
      );
      const names = [...container.querySelectorAll('button')].map((b) => b.textContent?.trim());
      expect(names).toContain('Longsword');
      expect(names).not.toContain(locale === 'en' ? 'Generate pools' : 'Générer les poules');
    },
  );
});

describe('the Pools page starts from the format', () => {
  it('the size starts from the format’s pool size; another Tournament from its own', async () => {
    // A lost answer keeps the page on its form: only what was sent is under test.
    serve({ ok: false, kind: 'network' });
    await openPage();
    await tap('Generate pools');
    expect(sent[0]?.body).toMatchObject({ targetSize: 6 });

    await tap('Rapier');
    await tap('Generate pools');
    expect(sent[1]).toEqual({
      path: '/api/v1/tournaments/t2/generate-pools',
      body: expect.objectContaining({ targetSize: 8 }),
    });
  });

  // Ruling 68: a Pool size is 3 to 12, as on the Format tab and at the API.
  it('the size buttons stay within 3 to 12', async () => {
    serve({ ok: false, kind: 'network' });
    await openPage();
    for (let i = 0; i < 5; i++) await tap('−');
    await tap('Generate pools');
    expect(sent[0]?.body).toMatchObject({ targetSize: 3 });

    for (let i = 0; i < 12; i++) await tap('+');
    await tap('Generate pools');
    expect(sent[1]?.body).toMatchObject({ targetSize: 12 });
  });
});

describe('the Pools page: a format without Pools', () => {
  it.each([
    ['a door', { reason: 'phase_not_in_format', phase: 'pool' }],
    ['the database (no phase named)', { reason: 'phase_not_in_format' }],
  ])('refused by %s: said with the Format tab, no overwrite asked', async (_, details) => {
    serve(refusal(details));
    await openPage();
    await tap('Generate pools');

    expect(page()).toContain(
      "This tournament's format has no Pools. Add them to the format first.",
    );
    expect(page()).not.toContain(en.organizer.pools.page.regenerateConfirmTitle);
    expect(formatLink()?.getAttribute('href')).toBe(
      '/org/org/events/ev1/tournaments/t1/settings#format',
    );
    expect(formatLink()?.textContent).toBe('Open the Format tab');
  });

  it('a new Generate takes the old refusal away', async () => {
    serve(refusal({ reason: 'phase_not_in_format', phase: 'pool' }));
    await openPage();
    await tap('Generate pools');
    expect(formatLink()).toBeDefined();

    serve({ ok: false, kind: 'network' });
    await tap('Generate pools');
    expect(formatLink()).toBeUndefined();
  });

  it('in French', async () => {
    serve(refusal({ reason: 'phase_not_in_format', phase: 'pool' }));
    await openPage('fr');
    await tap('Générer les poules');

    expect(page()).toContain(
      "Le format de ce tournoi n'a pas de poules. Ajoutez-les d'abord au format.",
    );
    expect(formatLink()?.textContent).toBe("Ouvrir l'onglet Format");
  });
});
