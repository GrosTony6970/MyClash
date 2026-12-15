import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { PoolSeat } from '@myclash/types/pool-standings';
import { I18nProvider } from '@/i18n/I18nProvider';
import PoolsPage from './page';
import { poolsRead } from './pools-read.fixtures';

/**
 * The Pools page's Generate banner (slice 7a T13, Call 23). Team Longsword holds a Club rule and
 * Lyon breaks it: the page names Lyon below the tab bar, on the Configure tab, and Generate still
 * sends its request. The banner blocks nothing. A Tournament of Fighters shows no banner, even when
 * its stored rules cannot be read, and reads no team.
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
vi.mock('./_tabs/MatchesTab', () => ({ MatchesTab: () => null }));
vi.mock('./_tabs/StandingsTab', () => ({ StandingsTab: () => null }));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const BANNER = 'These teams break a team rule or miss data: Lyon Blades. You can still generate.';
const RULES = [{ kind: 'club_same', min: 2 }];

const lyonSeat: PoolSeat = {
  sideId: 'team-lyon',
  kind: 'team',
  registrationId: null,
  name: 'Lyon Blades',
  personName: null,
  clubLabel: null,
  colour: 'red',
  logoUrl: null,
  hemaWeightedRating: null,
};
const lyon = {
  id: 'team-lyon',
  tournamentId: 't1',
  name: 'Lyon Blades',
  slug: 'lyon-blades',
  size: 2,
  seed: 1,
  color: 'red',
  logoUrl: null,
  members: [],
  unchecked: false,
  composition: { verdict: 'breaks', findings: [], rulesUnreadable: false },
};

/** Each request the page sent: its path, and the body of a write. */
let sent: Array<{ path: string; method: string | undefined; body: unknown }>;

function serve(kind: 'team' | 'individual') {
  sent = [];
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string; body?: unknown }) => {
      sent.push({ path, method: init?.method, body: init?.body });
      if (init?.method) return { ok: true, data: {} } as never;
      if (path === '/api/v1/events/ev1/tournaments') {
        // An individual row with rules that cannot be read: the notice alone would say that the
        // team rules were not checked, so only the page's team gate keeps it silent.
        const rules = kind === 'team' ? RULES : {};
        const row = { id: 't1', name: 'Team Longsword', entrant_kind: kind, team_rules: rules };
        return { ok: true, data: [row] } as never;
      }
      if (path === '/api/v1/tournaments/t1/pools') {
        return { ok: true, data: poolsRead(null) } as never;
      }
      if (path === '/api/v1/tournaments/t1/unassigned-fighters') {
        return { ok: true, data: [lyonSeat] } as never;
      }
      if (path === '/api/v1/tournaments/t1/teams') return { ok: true, data: [lyon] } as never;
      if (path === '/api/v1/tournaments/t1/conflict-check') {
        return { ok: true, data: { conflicts: [] } } as never;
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
  window.location.hash = '';
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function openPage(kind: 'team' | 'individual') {
  serve(kind);
  await act(async () => {
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <PoolsPage />
        </ToastProvider>
      </I18nProvider>,
    );
  });
  await settle();
}

const page = () => container.textContent ?? '';

describe('Pools page: the team rules banner', () => {
  it('names Lyon, and Generate still sends its request', async () => {
    await openPage('team');
    expect(page()).toContain(BANNER);

    const generate = [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Generate pools',
    );
    await act(async () => generate!.click());
    await settle();
    expect(sent.filter((call) => call.path.includes('generate-pools'))).toEqual([
      {
        path: '/api/v1/tournaments/t1/generate-pools',
        method: 'POST',
        body: { teamSpread: 'seed', targetSize: 8 },
      },
    ]);
  });

  it('a Tournament of Fighters: no banner, and no team read', async () => {
    await openPage('individual');
    expect(page()).not.toMatch(/team rule/i);
    expect(sent.some((call) => call.path.endsWith('/teams'))).toBe(false);
  });
});
