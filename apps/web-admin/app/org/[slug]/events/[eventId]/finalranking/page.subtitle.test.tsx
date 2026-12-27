import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { FinalRankingAnswer, LevelRun } from '@myclash/types';
import { I18nProvider } from '@/i18n/I18nProvider';
import FinalRankingPage from './page';

/**
 * S4: Marie's Pools-only Sabre ends by itself and its places appear. The line under the title said
 * "Bracket placement" though no bracket exists. It now says where the places come from: the last
 * pool round, or the Swiss phase; a bracket keeps its sentence.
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
  useOrganizerSelectedEvent: () => ({ orgName: null, events: [] }),
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const places = (source: FinalRankingAnswer['source']): FinalRankingAnswer => ({
  decided: true,
  source,
  livePhaseId: 'p1',
  entries: [
    {
      place: 1,
      entrantId: 'r1',
      kind: 'individual',
      fighterName: 'Ada',
      clubAbbrev: null,
      colour: null,
      poolScore: 4,
      resultKind: 'pool',
    },
  ],
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function subtitleOf(
  answer: FinalRankingAnswer,
  locale: 'en' | 'fr' = 'en',
  runs: LevelRun[] = [],
) {
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    if (path === '/api/v1/events/ev1/tournaments') {
      return { ok: true, data: [{ id: 't1', name: 'Sabre' }] } as never;
    }
    if (path === '/api/v1/tournaments/t1/final-ranking') return { ok: true, data: answer } as never;
    if (path === '/api/v1/tournaments/t1/bracket') return { ok: true, data: null } as never;
    if (path === '/api/v1/tournaments/t1/level-runs') return { ok: true, data: { runs } } as never;
    throw new Error(`unexpected request ${path}`);
  });
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <ToastProvider>
          <FinalRankingPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  expect(container.textContent).toContain('Ada');
  return container.querySelector('h1 + p')?.textContent ?? '';
}

// Ada and Grace are exactly level (operator, 2026-12-27). The page said "appears once the tournament is
// decided", and nobody would have known what to do.
it('a ranking that waits for the organiser shows who is level, and no "not decided yet"', async () => {
  const side = (fighterName: string) => ({
    entrantId: fighterName,
    kind: 'individual' as const,
    fighterName,
    clubAbbrev: null,
    colour: null,
  });
  const waits = { decided: false, source: null, entries: [], livePhaseId: null };
  const run: LevelRun = { place: 1, state: 'open', sides: [side('Ada'), side('Grace')] };

  await subtitleOf({ ...waits, waitsForOrganiser: true }, 'en', [run]);

  expect(container.textContent).toContain('Level for place 1');
  expect(container.textContent).not.toContain('appears once the tournament is decided');
  expect(container.querySelector('table')).toBeNull();
});

describe('the line under the final ranking title', () => {
  it('places from the Pools: the last pool round, never a bracket', async () => {
    expect(await subtitleOf(places('pools'))).toBe('The ranking after the last pool round.');
    expect(await subtitleOf(places('pools'), 'fr')).toBe(
      'Le classement après le dernier tour de poules.',
    );
  });

  it('places from the Swiss phase: its standings', async () => {
    expect(await subtitleOf(places('swiss'))).toBe('The Swiss standings when the phase ended.');
  });

  it('places from a bracket: the bracket sentence, as before', async () => {
    expect(await subtitleOf(places('bracket'))).toContain('Bracket placement');
  });
});
