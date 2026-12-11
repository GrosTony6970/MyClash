import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';
import { BRACKET } from './page.team.fixtures';

/**
 * The bracket page's Generate banner (slice 7a T13, Call 23). Team Longsword holds a Club rule
 * and Lyon breaks it: the page names Lyon above Generate, and Generate still sends its request.
 * The banner blocks nothing.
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
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const BANNER = 'These teams break a team rule or miss data: Lyon Blades. You can still generate.';
const GENERATE = '/api/v1/tournaments/t1/generate-bracket';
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

/** The generation requests the page sent. */
let sent: Array<{ path: string; method: string | undefined }>;

function serve() {
  sent = [];
  vi.mocked(apiRequest).mockImplementation(
    async (_base: string, path: string, init?: { method?: string }) => {
      if (path.startsWith(GENERATE)) {
        sent.push({ path, method: init?.method });
        return { ok: true, data: BRACKET } as never;
      }
      const answers: Record<string, unknown> = {
        '/api/v1/events/ev1/tournaments': [
          {
            id: 't1',
            name: 'Team Longsword',
            entrant_kind: 'team',
            team_rules: [{ kind: 'club_same', min: 2 }],
          },
        ],
        '/api/v1/tournaments/t1': { weapon: 'longsword' },
        '/api/v1/tournaments/t1/bracket': null,
        // No bracket: the page reads the teams still in (ruling 1373).
        '/api/v1/tournaments/t1/bracket-entrants': { entrantsIn: 1 },
        '/api/v1/tournaments/t1/registrations': [],
        '/api/v1/tournaments/t1/teams': [lyon],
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

describe('Bracket page: the team rules banner', () => {
  it('names Lyon above Generate, and Generate still sends its request', async () => {
    serve();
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

    const banner = [...container.querySelectorAll('[role="status"]')].find(
      (element) => element.textContent === BANNER,
    );
    expect(banner).toBeDefined();
    const generate = [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Generate bracket',
    );
    // Above Generate: the banner comes first in the page.
    expect(
      banner!.compareDocumentPosition(generate!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await act(async () => generate!.click());
    await settle();
    expect(sent).toEqual([{ path: GENERATE, method: 'POST' }]);
  });
});
