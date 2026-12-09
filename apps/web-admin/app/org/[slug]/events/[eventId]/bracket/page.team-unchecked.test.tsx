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
 * The crew editor of a team bout (the edit dialog's referee rows) says "MyClash cannot check these
 * Fighters" when either side's team is `unchecked` in the team list the page reads for the override
 * picker (slice 1c-2a, call 9). The list is the one owner: a read that failed or has not landed
 * also shows the note, so it never goes quiet because MyClash could not look.
 *
 * The story: Alpha (tm1) against Bravo (tm2). Alpha has a seat with no name.
 */

const captured = vi.hoisted(() => ({ openSlot: null as ((slotId: string) => void) | null }));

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
  BracketView: (props: { onOverrideSlot: (slotId: string) => void }) => {
    captured.openSlot = props.onOverrideSlot;
    return null;
  },
}));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const NOTICE =
  'MyClash cannot check these Fighters: a seat may have no name, or a member no MyClash profile';
const FAILED = {
  ok: false,
  kind: 'http',
  status: 500,
  detail: 'down',
  code: null,
  details: null,
  validationErrors: null,
};

type TeamsRead =
  'alpha-missing' | 'alpha-unchecked' | 'bravo-unchecked' | 'checked' | 'failed' | 'pending';

function serve(teams: TeamsRead) {
  const team = (id: string, name: string, unchecked: boolean) => ({
    id,
    name,
    seed: null,
    color: null,
    unchecked,
  });
  vi.mocked(apiRequest).mockImplementation(async (_base: string, path: string) => {
    if (path === '/api/v1/tournaments/t1/teams') {
      if (teams === 'pending') return new Promise(() => undefined) as never;
      if (teams === 'failed') return FAILED as never;
      return {
        ok: true,
        data: [
          ...(teams === 'alpha-missing' ? [] : [team('tm1', 'Alpha', teams === 'alpha-unchecked')]),
          team('tm2', 'Bravo', teams === 'bravo-unchecked'),
        ],
      } as never;
    }
    const answers: Record<string, unknown> = {
      '/api/v1/events/ev1/tournaments': [
        { id: 't1', name: 'Team Longsword', entrant_kind: 'team', team_rules: [] },
      ],
      '/api/v1/tournaments/t1': { weapon: 'longsword' },
      '/api/v1/tournaments/t1/bracket': BRACKET,
      '/api/v1/events/ev1/lices': [],
      '/api/v1/events/ev1/referee-skills': [],
      '/api/v1/events/ev1/referee-assignment-board': null,
    };
    if (!(path in answers)) throw new Error(`unexpected request ${path}`);
    return { ok: true, data: answers[path] } as never;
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
  captured.openSlot = null;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Opens the crew editor of the team bout, and answers its notice text (null: no notice). */
async function noticeOfCrewEditor(teams: TeamsRead) {
  serve(teams);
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
  await act(async () => captured.openSlot!('s1'));
  await settle();
  return document.body.querySelector('[role="note"]')?.textContent ?? null;
}

describe('the crew editor of a team bout', () => {
  it('says the Fighters cannot be checked when the first side is unchecked', async () => {
    expect(await noticeOfCrewEditor('alpha-unchecked')).toBe(NOTICE);
  });

  it('says it when the second side is unchecked', async () => {
    expect(await noticeOfCrewEditor('bravo-unchecked')).toBe(NOTICE);
  });

  it('says it when a team of the bout is not in the list the page read', async () => {
    expect(await noticeOfCrewEditor('alpha-missing')).toBe(NOTICE);
  });

  it('says nothing when both teams are checked', async () => {
    expect(await noticeOfCrewEditor('checked')).toBeNull();
  });

  it('says it when the team list read failed', async () => {
    expect(await noticeOfCrewEditor('failed')).toBe(NOTICE);
  });

  it('says it while the team list is not read yet', async () => {
    expect(await noticeOfCrewEditor('pending')).toBe(NOTICE);
  });
});
