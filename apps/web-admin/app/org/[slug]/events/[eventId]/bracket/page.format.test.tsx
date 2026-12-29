import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { DEFAULT_FORMAT, withCard } from '@myclash/types/tournament-format';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';

/**
 * The Bracket page follows the Tournament's format (S3, Task 9). Marie's Longsword is "Pools, then
 * double elimination" of 16: the page shows its type in words, picks none, and starts from 16. Her
 * Rapier is "Swiss, then single elimination": it offers "Seed from Swiss". A bracket the format does
 * not run is refused, in words, with the Format tab: the refusal is no "a bracket exists".
 */

/** The page's address: a case that follows a link sets it. */
const ADDRESS = vi.hoisted(() => ({ query: '' }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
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
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const TOURNAMENTS = [
  {
    id: 't1',
    name: 'Longsword',
    format_json: { ...withCard(DEFAULT_FORMAT, 'pools-double'), bracketSize: 16 },
  },
  { id: 't2', name: 'Rapier', format_json: withCard(DEFAULT_FORMAT, 'swiss-single') },
  // Pools only: no bracket, so no place in this page's picker (S3, Task 10).
  { id: 't3', name: 'Sabre', format_json: withCard(DEFAULT_FORMAT, 'pools-only') },
];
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

/** Two Tournaments with no bracket; every generation is answered with `answer`. */
function serve(answer: unknown) {
  sent = [];
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      if (path === '/api/v1/events/ev1/tournaments')
        return { ok: true, data: TOURNAMENTS } as never;
      if (/generate-bracket/.test(path)) {
        sent.push({ path, body: init?.body });
        return answer as never;
      }
      if (/^\/api\/v1\/tournaments\/t\d$/.test(path)) return { ok: true, data: {} } as never;
      if (/\/bracket$/.test(path)) return { ok: true, data: null } as never;
      if (/bracket-entrants$/.test(path)) return { ok: true, data: { entrantsIn: 16 } } as never;
      if (/registrations$/.test(path)) return { ok: true, data: [] } as never;
      if (path === '/api/v1/events/ev1/lices') return { ok: true, data: [] } as never;
      if (path === '/api/v1/events/ev1/referee-skills') return { ok: true, data: [] } as never;
      if (path === '/api/v1/events/ev1/referee-assignment-board') {
        return { ok: true, data: null } as never;
      }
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
  ADDRESS.query = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(answer: unknown, locale: 'en' | 'fr' = 'en') {
  serve(answer);
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <BracketPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

async function tap(label: string) {
  const button = [...document.body.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}

const page = () => document.body.textContent ?? '';
/** The option values of every select on the page. */
const options = () =>
  [...document.body.querySelectorAll('select')].flatMap((select) =>
    [...select.options].map((option) => option.value),
  );
const formatLink = () =>
  [...container.querySelectorAll('a')].find((a) => a.getAttribute('href')?.endsWith('#format'));
const LOST = { ok: false, kind: 'network' };

describe('the Bracket page offers the Tournaments with a bracket', () => {
  it('leaves out a Tournament whose format has none', async () => {
    await openPage(LOST);
    const names = [...document.body.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(names).toContain('Rapier');
    expect(names).not.toContain('Sabre');
  });
});

// Ruling 67: a link to a Tournament without a bracket opens it, says so, and offers no Generate.
describe('the Bracket page, by a link to a Tournament without a bracket', () => {
  it('says its format has none, with the Format tab, and offers no Generate', async () => {
    ADDRESS.query = 'tournamentId=t3';
    await openPage(LOST);
    expect(page()).toContain(
      "This tournament's format has no single elimination bracket. Add it to the format first.",
    );
    expect(formatLink()?.getAttribute('href')).toBe(
      '/org/org/events/ev1/tournaments/t3/settings#format',
    );
    const names = [...document.body.querySelectorAll('button')].map((b) => b.textContent?.trim());
    expect(names).not.toContain('Generate bracket');
  });
});

describe('the Bracket page starts from the format', () => {
  it('its type in words, no picker, the format’s size: sent as such', async () => {
    await openPage(LOST);
    expect(options()).not.toContain('single_elim');
    expect(options()).not.toContain('double_elim');
    expect(page()).toContain('Double elimination');
    expect(options()).not.toContain('by-swiss-rank');

    await tap('Generate bracket');
    expect(sent[0]?.body).toMatchObject({ phaseType: 'double_elim', bracketSize: 16 });
  });

  it('a format that starts with Swiss offers "Seed from Swiss", and sends a single bracket', async () => {
    await openPage(LOST);
    await tap('Rapier');
    expect(options()).toContain('by-swiss-rank');
    expect(page()).toContain('Single elimination');

    await tap('Generate bracket');
    // Untouched, it seeds from the Swiss standings: "Standard" would take the order of entry.
    expect(sent[0]?.body).toMatchObject({
      phaseType: 'single_elim',
      seedingStrategy: 'by-swiss-rank',
    });
    expect(sent[0]?.body).not.toHaveProperty('bracketSize');
  });
});

describe('the Bracket page: a bracket the format does not run', () => {
  it.each([
    ['a door', { reason: 'phase_not_in_format', phase: 'double_elim' }],
    ['the database (no phase named: the page names its own)', { reason: 'phase_not_in_format' }],
  ])('refused by %s: said with the Format tab, no overwrite asked', async (_, details) => {
    await openPage(refusal(details));
    await tap('Generate bracket');

    expect(page()).toContain(
      "This tournament's format has no double elimination bracket. Add it to the format first.",
    );
    expect(page()).not.toContain('Regenerate bracket?');
    expect(formatLink()?.getAttribute('href')).toBe(
      '/org/org/events/ev1/tournaments/t1/settings#format',
    );
  });

  it('a new Generate takes the old refusal away', async () => {
    await openPage(refusal({ reason: 'phase_not_in_format', phase: 'double_elim' }));
    await tap('Generate bracket');
    expect(formatLink()).toBeDefined();

    serve(LOST);
    await tap('Generate bracket');
    expect(formatLink()).toBeUndefined();
  });

  it('in French', async () => {
    await openPage(refusal({ reason: 'phase_not_in_format', phase: 'double_elim' }), 'fr');
    await tap('Générer le tableau');

    expect(page()).toContain(
      "Le format de ce tournoi n'a pas de tableau à élimination double. Ajoutez-le d'abord au format.",
    );
    expect(formatLink()?.textContent).toBe("Ouvrir l'onglet Format");
  });
});
