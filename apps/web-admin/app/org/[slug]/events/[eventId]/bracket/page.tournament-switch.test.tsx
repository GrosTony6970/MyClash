// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@myclash/ui';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import BracketPage from './page';

/**
 * The organiser goes from the bracket of one Tournament to a small one of another. That is another
 * board, not a change of this one: nothing on it may slide in, however few names it holds. The page
 * takes the board away in between, but an answer that comes at once lands in the same paint (as it
 * does here), so the board itself must know the difference. A name that arrives later slides.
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
  useOrganizerSelectedEvent: () => ({ events: [{ id: 'ev1', status: 'draft' }] }),
}));
const poll = vi.hoisted(() => ({ now: () => {} }));
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeWithFallback: (options: { onFallbackPoll: () => void }) => {
    poll.now = options.onFallbackPoll;
  },
}));
vi.mock('./_tabs/RefereesTab', () => ({ RefereesTab: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

/** A bracket of two: one bout, `blue` still to come when it is null. */
const bracket = (id: string, red: string, blue: string | null) => ({
  phaseId: `phase-${id}`,
  phaseType: 'single_elim',
  bracketSize: 2,
  fighterCount: 2,
  byeCount: 0,
  rounds: 1,
  grandFinalReset: false,
  secondChanceTarget: 'gold',
  bronzeMatch: false,
  repechageEntrySize: null,
  totalSlots: 1,
  slots: [
    {
      id: `final-${id}`,
      round: 1,
      position: 1,
      redFighterName: red,
      blueFighterName: blue,
      redSideId: `reg-${red}`,
      blueSideId: blue && `reg-${blue}`,
      winnerSideId: null,
      red: null,
      blue: null,
      redScore: null,
      blueScore: null,
      status: 'scheduled',
      matchId: null,
    },
  ],
});

let brackets: Record<string, object>;
let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  // The timer that ends a movement stands still: a slow machine must not end it before the look.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  brackets = { t1: bracket('t1', 'Ada', 'Mary'), t2: bracket('t2', 'Grace', null) };
  vi.mocked(apiRequest)
    .mockReset()
    .mockImplementation(async (_base: string, path: string) => {
      const [, id, read] = /\/tournaments\/(t\d)(?:\/([\w-]+))?$/.exec(path) ?? [];
      const answer = path.endsWith('/events/ev1/tournaments')
        ? [
            { id: 't1', name: 'Longsword' },
            { id: 't2', name: 'Sabre' },
          ]
        : read === 'bracket'
          ? brackets[id!]
          : id && !read
            ? { weapon: 'longsword' }
            : [];
      return { ok: true, data: answer } as never;
    });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function settle() {
  for (let i = 0; i < 5; i++)
    await act(async () => {
      await new Promise((resolve) => setImmediate(resolve));
    });
}

const sliding = () => [...container.querySelectorAll('.motion-slide-in')].map((n) => n.textContent);
const board = () =>
  [...container.querySelectorAll('[data-bracket-slot-id] span.truncate')].map((n) => n.textContent);

describe("the organisers' bracket", () => {
  it('of another Tournament appears still, and the next name on it slides in', async () => {
    await act(async () =>
      root.render(
        <I18nProvider locale="en">
          <ToastProvider>
            <BracketPage />
          </ToastProvider>
        </I18nProvider>,
      ),
    );
    await settle();
    expect(board()).toEqual(['Ada', 'Mary']);
    expect(sliding()).toEqual([]);

    const sabre = [...container.querySelectorAll('button')].find((b) => b.textContent === 'Sabre');
    await act(async () => sabre!.click());
    await settle();
    expect(board()).toEqual(['Grace', '-']);
    expect(sliding()).toEqual([]);

    brackets.t2 = bracket('t2', 'Grace', 'Emmy');
    await act(async () => poll.now());
    await settle();
    expect(board()).toEqual(['Grace', 'Emmy']);
    expect(sliding()).toEqual(['Emmy']);
  });
});
