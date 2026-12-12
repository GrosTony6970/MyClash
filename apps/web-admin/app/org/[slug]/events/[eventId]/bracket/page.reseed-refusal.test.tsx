import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import type * as Ui from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { BRACKET } from './page.team.fixtures';

/**
 * The reseed is a fill (ruling 1391): it meets the fill's Pools gate, a 409 that names its reason
 * (slice 10 Call 5). The reseed said "a Round 1 match has started" for every 409, and the fill
 * said the API's English sentence. Both clicks now name the gate in the reader's language.
 *
 * The page was read while the Pools were finished; a Pool bout has been put back in play since,
 * so the API refuses.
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
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'running' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  BracketView: () => null,
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/** A 409 as the API's error filter sends it: the sentence in `detail`, the rest in `details`. */
const refused = (detail: string, details: Record<string, unknown>) => ({
  ok: false,
  kind: 'http',
  status: 409,
  detail,
  code: 'CONFLICT',
  details,
  validationErrors: null,
});
const POOLS_RUNNING = refused('Pools have not finished yet', { reason: 'pools_not_finished' });
const ROUND_ONE_STARTED = refused(
  'Cannot populate Round 1 — at least one match has already started.',
  { blockingMatchIds: ['m1'] },
);

/** A bracket after Pools the page read as finished. */
const AFTER_POOLS = { ...BRACKET, hasPoolPhase: true, poolsCompleted: true };

/** The paths of the writes the page sent. */
let sent: string[];

function serve(refusal: unknown) {
  sent = [];
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string }) => {
      if ((init?.method ?? 'GET') !== 'GET') {
        sent.push(path);
        return refusal as never;
      }
      const answers: Record<string, unknown> = {
        '/api/v1/events/ev1/tournaments': [
          { id: 't1', name: 'Team Longsword', entrant_kind: 'team', team_rules: [] },
        ],
        '/api/v1/tournaments/t1': { weapon: 'longsword' },
        '/api/v1/tournaments/t1/bracket': AFTER_POOLS,
        '/api/v1/tournaments/t1/registrations': [],
        '/api/v1/tournaments/t1/teams': [],
        '/api/v1/events/ev1/lices': [],
        '/api/v1/events/ev1/referee-skills': [],
        '/api/v1/events/ev1/referee-assignment-board': null,
      };
      if (!(path in answers)) throw new Error(`unexpected request ${path}`);
      return { ok: true, data: answers[path] } as never;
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
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(refusal: unknown, locale: 'en' | 'fr') {
  serve(refusal);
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
  const button = [...document.body.querySelectorAll('button')].find((candidate) =>
    candidate.textContent?.trim().startsWith(label),
  );
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}

const page = () => document.body.textContent ?? '';

describe('the bracket page names the Pools gate on both fill clicks', () => {
  it('a reseed while a Pool runs: the Pools are not finished, in French', async () => {
    await openPage(POOLS_RUNNING, 'fr');
    await tap('Re-tirer le 1er tour');
    await tap('Appliquer');

    expect(sent).toEqual(['/api/v1/phases/ph1/reseed']);
    expect(page()).toContain('Les poules ne sont pas encore terminées');
    // Base: "a Round 1 match has started", for every 409.
    expect(page()).not.toContain('Certains matchs du 1er tour sont déjà lancés');
  });

  it('a reseed once a Round 1 bout has started: Round 1 has started', async () => {
    await openPage(ROUND_ONE_STARTED, 'en');
    await tap('Re-seed Round 1');
    await tap('Apply');

    expect(sent).toEqual(['/api/v1/phases/ph1/reseed']);
    expect(page()).toContain('Some Round 1 matches have already started — cannot reseed.');
  });

  it('a fill while a Pool runs: the Pools are not finished, in French', async () => {
    await openPage(POOLS_RUNNING, 'fr');
    await tap('Remplir le tableau');

    expect(sent).toEqual(['/api/v1/tournaments/t1/populate-bracket']);
    expect(page()).toContain('Les poules ne sont pas encore terminées');
    // Base: the API's English sentence.
    expect(page()).not.toContain('Pools have not finished yet');
  });
});

/** A 400 that names its refusal in its top-level `code`, the API's sentence in `detail`. */
const badRequest = (
  detail: string,
  code: string,
  details: Record<string, number> | null = null,
) => ({
  ok: false,
  kind: 'http',
  status: 400,
  detail,
  code,
  details,
  validationErrors: null,
});

describe('the bracket page names a seeding that cannot run yet on both fill clicks', () => {
  it('a reseed by Pool rank with no Pool phase: said in French', async () => {
    const english = 'Seeding strategy "by-pool-rank" requires a pool phase.';
    await openPage(badRequest(english, 'pool_rank_needs_pools'), 'fr');
    await tap('Re-tirer le 1er tour');
    await tap('Appliquer');

    expect(sent).toEqual(['/api/v1/phases/ph1/reseed']);
    expect(page()).toContain('Le tirage par rang de poule demande une phase de poules');
    // Base: the API's English sentence.
    expect(page()).not.toContain(english);
  });

  it('a fill by Swiss rank before the Swiss phase is over: said in French', async () => {
    const english = 'by-swiss-rank seeding needs the Swiss phase to be finished.';
    const rounds = { roundsCompleted: 2, roundCount: 5 };
    await openPage(badRequest(english, 'swiss_not_finished', rounds), 'fr');
    await tap('Remplir le tableau');

    expect(sent).toEqual(['/api/v1/tournaments/t1/populate-bracket']);
    expect(page()).toContain('Le tirage par rang suisse demande une phase suisse terminée');
    expect(page()).toContain('(rondes terminées : 2 sur 5)');
    // Base: the API's English sentence.
    expect(page()).not.toContain(english);
  });
});
