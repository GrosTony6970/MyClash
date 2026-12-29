import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import type * as Ui from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { BRACKET, PLAYED } from './page.team.fixtures';

/**
 * The bracket page of a team Tournament (slice 1c-1). A team side is no Registration: the forfeit
 * names the team (`forfeitingTeamId`), the slot override picks among the Tournament's teams and
 * sends `teamAId` (call 4), and the dialogs do not offer what a team Tournament refuses — double
 * elimination (call 3). A seed by rating is offered: a team is rated by its named seat-holders
 * (ruling 1109). With no Pools the page speaks of the teams' seed order (ruling 982).
 */

const captured = vi.hoisted(() => ({
  openSlot: null as ((slotId: string) => void) | null,
  podium: null as unknown,
}));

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
vi.mock('@/components/WhatGoes', () => ({
  WhatGoes: (of: { tournamentId: string; phaseId?: string | null }) =>
    `numbers of ${of.tournamentId} ${of.phaseId}`,
}));
vi.mock('@/components/organizer-event-context', () => ({
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'running' }] }),
}));
vi.mock('@/lib/supabase-browser', () => ({ useRealtimeWithFallback: () => {} }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/ui', async (importOriginal) => ({
  ...(await importOriginal<typeof Ui>()),
  BracketView: (props: { onOverrideSlot: (slotId: string) => void }) => {
    captured.openSlot = props.onOverrideSlot;
    return null;
  },
  MedalPodium: (props: { podium: unknown }) => {
    captured.podium = props.podium;
    return null;
  },
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

interface Sent {
  method: string;
  path: string;
  body: unknown;
}
let sent: Sent[];

interface Serve {
  bracket?: unknown;
  /** A write's own answer, by path; null lets the write succeed. */
  write?: (path: string) => unknown;
}

function serve({ bracket = BRACKET, write = () => null }: Serve = {}) {
  sent = [];
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      const method = init?.method ?? 'GET';
      if (method !== 'GET') {
        sent.push({ method, path, body: init?.body });
        const answer = write(path);
        if (answer) return answer as never;
        if (path.endsWith('/populate-bracket')) {
          return { ok: true, data: { source: 'registration-seed', warnings: [] } } as never;
        }
        if (path.includes('/generate-bracket')) return { ok: true, data: BRACKET } as never;
        return { ok: true, data: {} } as never;
      }
      const answers: Record<string, unknown> = {
        '/api/v1/events/ev1/tournaments': [
          { id: 't1', name: 'Team Longsword', entrant_kind: 'team', team_rules: [] },
        ],
        '/api/v1/tournaments/t1': { weapon: 'longsword' },
        '/api/v1/tournaments/t1/bracket': bracket,
        // Read only while no bracket exists: the teams still in (ruling 1373).
        '/api/v1/tournaments/t1/bracket-entrants': { entrantsIn: 2 },
        '/api/v1/tournaments/t1/registrations': [],
        '/api/v1/tournaments/t1/teams': [
          { id: 'tm2', name: 'Bravo', seed: null, color: 'purple' },
          { id: 'tm3', name: 'Charlie', seed: 1, color: 'red' },
        ],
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
  captured.openSlot = null;
  captured.podium = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(options: Serve = {}, locale: 'en' | 'fr' = 'en') {
  serve(options);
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

async function openSlot(slotId: string) {
  expect(captured.openSlot, 'the bracket was not drawn').not.toBeNull();
  await act(async () => captured.openSlot!(slotId));
  await settle();
}

const page = () => document.body.textContent ?? '';
/** The option values of every select on the page, one list per select. */
const selects = () =>
  [...document.body.querySelectorAll('select')].map((select) =>
    [...select.options].map((option) => option.value),
  );

describe('Bracket page of a team Tournament', () => {
  it('forfeits a team side by its team', async () => {
    await openPage();
    await openSlot('s1');

    await tap('Team 1 forfeits');
    await tap('Record forfeit');

    expect(sent).toEqual([
      {
        method: 'POST',
        path: '/api/v1/matches/m1/forfeit',
        body: { forfeitingTeamId: 'tm1', reason: 'voluntary' },
      },
    ]);
  });

  // The slot keys its blue side but sends no typed side for it: no Registration and no team to
  // forfeit. The sentence names what is missing, never an id.
  it('names the side, never an id, when the side to forfeit holds nobody', async () => {
    const [s1] = BRACKET.slots;
    await openPage({ bracket: { ...BRACKET, slots: [{ ...s1!, blue: null }] } });
    await openSlot('s1');

    await tap('Team 2 forfeits');
    await tap('Record forfeit');

    expect(sent).toEqual([]);
    expect(page()).toContain('This side has no fighter or team yet.');
    expect(page()).not.toContain('registration id');
  });

  it('overrides a slot with a team of the Tournament', async () => {
    await openPage();
    await openSlot('s1');

    expect(page()).toContain('Side A (team 1)');
    const charlie = [...document.body.querySelectorAll('button')].filter(
      (button) => button.textContent?.trim() === 'Charlie',
    );
    expect(charlie).toHaveLength(2);
    await act(async () => charlie[0]!.click());
    await tap('Save');

    expect(sent).toEqual([
      { method: 'PATCH', path: '/api/v1/bracket-slots/s1', body: { teamAId: 'tm3' } },
    ]);
  });

  it('offers no double elimination, and a seed by rating, when generating', async () => {
    await openPage({ bracket: null });

    // The bracket's type is the format's, said in words (S3): a team's is single elimination.
    const options = selects().flat();
    expect(options).not.toContain('single_elim');
    expect(options).not.toContain('double_elim');
    expect(page()).toContain('Single elimination');
    expect(options).toContain('snake');
    expect(options).toContain('by-rating');
    expect(options).not.toContain('by-swiss-rank');

    await tap('Generate bracket');
    expect(sent).toEqual([
      expect.objectContaining({
        path: '/api/v1/tournaments/t1/generate-bracket',
        body: { phaseType: 'single_elim', seedingStrategy: 'snake' },
      }),
    ]);
  });

  it('offers a seed by rating when reseeding, and sends it', async () => {
    await openPage();
    await tap('Re-seed Round 1');

    const reseed = selects().find((values) => values.includes('random'));
    expect(reseed).toEqual(['snake', 'by-rating', 'random', 'by-pool-rank']);
    const select = [...document.body.querySelectorAll('select')].find((candidate) =>
      [...candidate.options].some((option) => option.value === 'random'),
    )!;
    await act(async () => {
      select.value = 'by-rating';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await tap('Apply');

    expect(sent).toEqual([
      { method: 'POST', path: '/api/v1/phases/ph1/reseed', body: { strategy: 'by-rating' } },
    ]);
  });

  it('names a refusal of the kind on a reseed, not "Round 1 has started"', async () => {
    // The page offers no strategy a team refuses on a reseed today; the API still may refuse one.
    const NOT_SUPPORTED = {
      ok: false,
      kind: 'http',
      status: 409,
      detail: 'A team Tournament takes no double elimination and no Swiss phase yet.',
      code: 'CONFLICT',
      details: { reason: 'team_tournament_not_supported' },
      validationErrors: null,
    };
    await openPage({ write: (path) => (path.endsWith('/reseed') ? NOT_SUPPORTED : null) });
    await tap('Re-seed Round 1');
    await tap('Apply');

    expect(sent.map((s) => s.path)).toEqual(['/api/v1/phases/ph1/reseed']);
    expect(page()).toContain('Double elimination and Swiss do not take teams yet.');
    expect(page()).not.toContain('Some Round 1 matches have already started');
  });

  it('speaks of the teams’ seed order when there are no Pools', async () => {
    await openPage();

    await tap('Re-seed Round 1');
    expect(page()).toContain('Standard — pool rank, or team seed order (recommended)');
    expect(page()).not.toContain('registration seed');

    await tap('Auto-populate bracket');
    expect(page()).toContain('the seeded teams first');
    await tap('Seed in team seed order');

    expect(sent.map((s) => s.path)).toEqual(['/api/v1/tournaments/t1/populate-bracket']);
    expect(page()).toContain('Bracket populated in team seed order (no pool data)');
    expect(page()).not.toContain('from registration');
  });

  it('speaks of the teams’ seed order in French', async () => {
    await openPage({}, 'fr');

    await tap('Remplir le tableau');
    await tap('Classer par têtes de série des équipes');

    expect(page()).toContain(
      "Tableau rempli dans l'ordre des têtes de série des équipes (aucune donnée de poule)",
    );
  });

  /** The config card's figure under its label. */
  const configFigure = (label: string) =>
    [...document.body.querySelectorAll('p')].find((p) => p.textContent === label)
      ?.nextElementSibling?.textContent;

  it('counts the bracket’s teams on the config card, not its fighters', async () => {
    await openPage();
    expect(configFigure('Teams')).toBe('2');
    expect(configFigure('Fighters')).toBeUndefined();
  });

  it('counts the bracket’s teams in French', async () => {
    await openPage({}, 'fr');
    expect(configFigure('Équipes')).toBe('2');
    expect(configFigure('Combattants')).toBeUndefined();
  });

  it('says the bracket to generate is for the teams, in English and French', async () => {
    await openPage({ bracket: null });
    expect(page()).toContain("lock in the matchups for the tournament's teams.");
    expect(page()).not.toContain('registered fighters');

    act(() => root.unmount());
    root = createRoot(container);
    await openPage({ bracket: null }, 'fr');
    expect(page()).toContain('figer les rencontres des équipes du tournoi.');
    expect(page()).not.toContain('combattants inscrits');
  });

  it('says a deleted bracket is re-created from the teams', async () => {
    await openPage();
    await tap('Delete bracket');
    expect(page()).toContain("You can re-create the bracket later from the tournament's teams.");
    expect(page()).not.toContain('registered fighters');
  });

  it('draws the champion team with its colour on the podium', async () => {
    await openPage({ bracket: PLAYED });

    expect(captured.podium).toMatchObject({
      gold: { fighterName: 'Alpha', colour: 'green' },
      silver: { fighterName: 'Bravo', colour: 'purple' },
      bronze: { fighterName: 'Delta', colour: 'blue' },
      fourth: { fighterName: 'Charlie', colour: 'red' },
    });
  });
});
