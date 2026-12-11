import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { bracket } from './page.populate-choice.fixtures';

/**
 * Generate refuses a bracket bigger than the field (ruling 1373). Six Fighters are still in the
 * Sabre Tournament; Marc types 8 in "Qualify count". The page shows "Fighters still in: 6" under
 * the box, and the box will not go above 6 (Call 11). The count is read only while no bracket
 * exists (Call 10). A failed count read shows no line and no cap: the API stays the owner of the
 * refusal, and the page says that refusal by its code, in the reader's language (Call 9).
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
/** The page's 30 s re-read, kept so a case can run it. */
const realtime = vi.hoisted(() => ({ poll: null as (() => void) | null }));
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (opts: { onFallbackPoll: () => void }) => {
    realtime.poll = opts.onFallbackPoll;
  },
}));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const COUNT = '/api/v1/tournaments/t1/bracket-entrants';
const GENERATE = '/api/v1/tournaments/t1/generate-bracket';

/** A 400 of Generate, with the API's English sentence and its numbers in `details`. */
const refusal = (code: string, details: Record<string, number>) => ({
  ok: false,
  kind: 'http',
  status: 400,
  detail: 'An English sentence from the API.',
  code,
  details,
  validationErrors: null,
});

interface Serve {
  kind?: 'individual' | 'team';
  /** The stored bracket; null: none yet. */
  saved?: unknown;
  /** The count's answer; null: the read fails. */
  entrantsIn?: number | null;
  /** Generate's answer; null: it succeeds. */
  generate?: unknown;
}

/** The Generate bodies the page sent. */
let generated: unknown[];
/** What the count read answers now; a case changes it before a re-read. */
let countAnswer: unknown;

function serve({ kind = 'individual', saved = null, entrantsIn = 6, generate = null }: Serve) {
  generated = [];
  countAnswer =
    entrantsIn === null ? { ok: false, kind: 'network' } : { ok: true, data: { entrantsIn } };
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      if (path.startsWith(GENERATE) && init?.method === 'POST') {
        generated.push(init.body);
        return (generate ?? { ok: true, data: bracket(null, null) }) as never;
      }
      if (path === COUNT) return countAnswer as never;
      // The Longsword Tournament: no bracket, and its count read fails.
      if (path === '/api/v1/tournaments/t2/bracket-entrants') return { ok: false, kind: 'network' };
      const answers: Record<string, unknown> = {
        '/api/v1/events/ev1/tournaments': [
          { id: 't1', name: 'Sabre', entrant_kind: kind, team_rules: [] },
          { id: 't2', name: 'Longsword', entrant_kind: 'individual', team_rules: [] },
        ],
        '/api/v1/tournaments/t1': { weapon: 'sabre' },
        '/api/v1/tournaments/t1/bracket': saved,
        '/api/v1/tournaments/t1/registrations': [],
        '/api/v1/tournaments/t1/teams': [],
        '/api/v1/tournaments/t2': { weapon: 'longsword' },
        '/api/v1/tournaments/t2/bracket': null,
        '/api/v1/tournaments/t2/registrations': [],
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
  realtime.poll = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(story: Serve, locale: 'en' | 'fr' = 'en') {
  serve(story);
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

const page = () => container.textContent ?? '';
const qualifyBox = (label = 'Qualify count (top N from pools)') =>
  container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!;
const countReads = () =>
  vi.mocked(apiRequest).mock.calls.filter(([, path]) => path === COUNT).length;

async function type(value: string, label?: string) {
  await act(async () => {
    const box = qualifyBox(label);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function poll() {
  expect(realtime.poll, 'the page registered no poll').not.toBeNull();
  await act(async () => realtime.poll!());
  await settle();
}

async function tap(label: string) {
  const button = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent?.trim() === label,
  );
  expect(button, `no button named ${label}`).toBeDefined();
  await act(async () => button!.click());
  await settle();
}

describe('the bracket page shows the entrants still in and caps the qualify box (ruling 1373)', () => {
  it('no bracket, six still in: the line, a box capped at 6, and Generate sends 6', async () => {
    await openPage({});

    // Base: no line, and the 8 typed was sent.
    expect(page()).toContain('Fighters still in: 6');
    await type('8');
    expect(qualifyBox().value).toBe('6');
    expect(qualifyBox().max).toBe('6');

    await tap('Generate bracket');
    expect(generated).toEqual([
      { phaseType: 'single_elim', seedingStrategy: 'snake', qualifyCount: 6 },
    ]);
  });

  it('a Tournament with a bracket reads no count', async () => {
    await openPage({ saved: bracket(null, null) });

    expect(page()).toContain('Grace');
    expect(countReads()).toBe(0);
  });

  it('a team Tournament counts its teams still in', async () => {
    await openPage({ kind: 'team', entrantsIn: 3 });

    expect(page()).toContain('Teams still in: 3');
    expect(page()).not.toContain('Fighters still in');
  });

  it('a switch of Tournament forgets the count: another Tournament’s failed read shows no line', async () => {
    await openPage({});
    expect(page()).toContain('Fighters still in: 6');

    await tap('Longsword');

    expect(page()).not.toContain('still in:');
  });

  it('a failed count read: no line, no cap, and the API refuses what is typed', async () => {
    await openPage({ entrantsIn: null });

    expect(countReads()).toBe(1);
    expect(page()).not.toContain('still in:');
    await type('8');
    await tap('Generate bracket');
    expect(generated).toEqual([
      { phaseType: 'single_elim', seedingStrategy: 'snake', qualifyCount: 8 },
    ]);
  });

  it.each([1, 0])('%i still in: the box is never capped below 2', async (entrantsIn) => {
    await openPage({ entrantsIn });

    expect(page()).toContain(`Fighters still in: ${entrantsIn}`);
    await type('8');
    expect(qualifyBox().value).toBe('2');
    expect(qualifyBox().max).toBe('2');
  });

  // The 30 s re-read while no bracket exists keeps the count fresh (Race 3). A failed re-read
  // clears it, as a failed first read shows none; its own abort (the next re-read) keeps it.
  it('a failed re-read clears the count: no line, no cap', async () => {
    await openPage({});
    expect(page()).toContain('Fighters still in: 6');

    countAnswer = { ok: false, kind: 'network' };
    await poll();

    expect(countReads()).toBe(2);
    expect(page()).not.toContain('still in:');
    await type('8');
    expect(qualifyBox().value).toBe('8');
    expect(qualifyBox().max).toBe('');
  });

  it('an aborted re-read keeps the count', async () => {
    await openPage({});

    countAnswer = { ok: false, kind: 'aborted' };
    await poll();

    expect(countReads()).toBe(2);
    expect(page()).toContain('Fighters still in: 6');
    await type('8');
    expect(qualifyBox().value).toBe('6');
  });

  it('Generate refused above the entrants still in: the sentence with the server’s numbers', async () => {
    const generate = refusal('bracket_above_entrants', { entrantsIn: 6, qualifyCount: 8 });
    await openPage({ entrantsIn: null, generate });

    await type('8');
    await tap('Generate bracket');

    expect(page()).toContain(
      'Only 6 are still in: a bracket cannot qualify 8. Lower the qualify count, or leave it on ' +
        'Auto and pick a bracket size: the places above 6 are then byes.',
    );
    expect(page()).not.toContain('An English sentence from the API.');
  });

  it('the same refusal in French', async () => {
    const generate = refusal('bracket_above_entrants', { entrantsIn: 6, qualifyCount: 8 });
    await openPage({ entrantsIn: null, generate }, 'fr');

    await type('8', 'Nombre de qualifiés (top N des poules)');
    await tap('Générer le tableau');

    expect(page()).toContain("Seulement 6 encore en lice : impossible d'en qualifier 8.");
    expect(page()).not.toContain('An English sentence from the API.');
  });

  it('Generate refused for two byes that meet: its sentence', async () => {
    const generate = refusal('bracket_byes_meet', {
      bracketSize: 16,
      fighterCount: 6,
      largestSize: 8,
    });
    await openPage({ generate });

    await tap('Generate bracket');

    expect(page()).toContain(
      'A bracket of 16 for 6 has a first-round bout between two byes, and the bout after it ' +
        'would wait for ever. Pick a bracket size of 8 or less.',
    );
  });
});
