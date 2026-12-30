/**
 * What a Retry, a late answer and a refusal must not do (the independent review of the unread screens):
 * throw away what somebody typed or opened, take a good answer off the screen, or promise a second try
 * that can never work.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { useOrganizerSelectedEvent } from '@/components/organizer-event-context';
import DashboardPage from '../../page';
import { buttons, openScreen, press, settle, text } from '../../unread-screens.fixtures';
import { API, FAILED_READ, FORBIDDEN_READ, ORG_READ, type } from './archived-page.fixtures';
import EventChatPage from './chat/page';
import MatchDetailPage from './matches/[matchId]/page';
import { TournamentQueryPanel } from './TournamentQueryPanel';
import { RecapTab } from './tournaments/[tournamentId]/settings/_components/RecapTab';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1', matchId: 'm1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const EVENT = '/api/v1/events/ev1';
const EVENT_READ = { [EVENT]: { id: 'ev1', slug: 'open', name: 'Open', status: 'published' } };
const AI_KEY = '/api/v1/organizations/org-1/ai-settings';
const CHATS = `${EVENT}/chat/conversations`;
const chat = (id: string, content: string) => ({
  ...{ id, eventId: 'ev1', tournamentId: null, title: id },
  messages: [{ id: `m-${id}`, role: 'assistant', content, toolCalls: [], proposal: null }],
});
const CHAT = {
  ...EVENT_READ,
  [AI_KEY]: { hasKey: true },
  [CHATS]: [
    { id: 'Pools', title: 'Pools' },
    { id: 'Bracket', title: 'Bracket' },
  ],
  [`${CHATS}/Pools`]: chat('Pools', 'Two pools of six'),
  [`${CHATS}/Bracket`]: chat('Bracket', 'Sixteen seats'),
};

describe('the chat of an Event', () => {
  it('stays on the new conversation when Retry reads the club again', async () => {
    let down = true;
    await openScreen(
      { page: <EventChatPage />, others: CHAT },
      { [AI_KEY]: () => (down ? FAILED_READ : { hasKey: true }) },
    );
    expect(text()).toContain('Two pools of six');
    await press('New conversation');
    down = false;
    await press('Retry');
    expect(text()).not.toContain('Two pools of six');
    expect(buttons('Retry')).toEqual([]);
  });

  it('keeps the conversation on screen when an older click fails late', async () => {
    let failBracket!: (answer: unknown) => void;
    await openScreen(
      { page: <EventChatPage />, others: CHAT },
      { [`${CHATS}/Bracket`]: () => new Promise((resolve) => (failBracket = resolve)) },
    );
    await press('Bracket');
    await press('Pools');
    expect(text()).toContain('Two pools of six');
    await act(async () => failBracket(FAILED_READ));
    await settle();
    expect(text()).toContain('Two pools of six');
    expect(document.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('the questions on a Tournament', () => {
  const QUERY = '/api/v1/tournaments/t-1/query';
  const rule = () => document.querySelector<HTMLSelectElement>('#queryAccessPolicy')!;

  it('keep a rule that is changed and not saved when Retry reads the history', async () => {
    let down = true;
    await openScreen(
      {
        page: (
          <TournamentQueryPanel
            apiUrl={API}
            tournaments={[{ id: 't-1', name: 'Longsword' }]}
            readOnly={false}
          />
        ),
        others: EVENT_READ,
      },
      {
        [`${QUERY}/history`]: () => (down ? FAILED_READ : { queries: [] }),
        [`${QUERY}/settings`]: {
          accessPolicy: 'anyone_with_tournament_access',
          rateLimitPerHour: 7,
        },
      },
    );
    await act(async () => type(rule(), 'organizers_head_judges'));
    down = false;
    await press('Retry');
    expect(buttons('Retry')).toEqual([]);
    expect(rule().value).toBe('organizers_head_judges');
  });
});

describe('the page of a club', () => {
  it('keeps the name being typed when Retry reads the numbers', async () => {
    let down = true;
    const stats = {
      ...{ eventsTotal: 4, upcomingEvents: 1, tournamentsTotal: 9 },
      ...{ fighterParticipations: 120, refereeParticipations: 14 },
    };
    await openScreen(
      { page: <DashboardPage /> },
      {
        '/api/v1/organizations/org-1/dashboard-stats': () => (down ? FAILED_READ : stats),
      },
    );
    const name = () =>
      [...document.querySelectorAll<HTMLInputElement>('input')].find((i) => i.value.length > 3)!;
    expect(name().value).toBe('Club');
    await act(async () => type(name(), 'Club of Lyon'));
    down = false;
    await press('Retry');
    expect(text()).toContain('120');
    expect(name().value).toBe('Club of Lyon');
  });
});

describe('a read of admins or editors alone', () => {
  it('leaves the recap tab with its reason, and no Retry', async () => {
    await openScreen(
      { page: <RecapTab tournamentId="t1" closedWhy="For the club's admins." /> },
      { '/api/v1/generated-content/tournament_recap/t1?locale=en': FORBIDDEN_READ },
    );
    expect(text()).toContain("For the club's admins.");
    expect(text()).not.toContain('No recap');
    expect(buttons('Retry')).toEqual([]);
  });

  it('leaves the bout without its forfeit form, and no Retry', async () => {
    const M1 = '/api/v1/matches/m1';
    await openScreen(
      { page: <MatchDetailPage />, others: EVENT_READ },
      {
        [M1]: { id: 'm1', status: 'running', red_score: 5, blue_score: 3 },
        [`${M1}/summary`]: { redName: 'Ana Roux', blueName: 'Zoe Petit', matchLabel: 'P1M1' },
        [`${M1}/uncomplete-preflight`]: null,
        [`${M1}/exchanges`]: [],
        [`${M1}/score-corrections`]: [],
        [`${M1}/audit-log?limit=50`]: [],
        [`${M1}/forfeit`]: FORBIDDEN_READ,
      },
    );
    expect(text()).toContain('Ana Roux');
    expect(buttons('Retry')).toEqual([]);
    expect(buttons('Record forfeit')).toEqual([]);
    expect(buttons('Override result')).toEqual([]);
  });
});

describe('the Event picker of a club', () => {
  it('says nothing of its Events when a read of the club after a save fails', async () => {
    let down = false;
    const Probe = () => {
      const { eventsError, refetchOrg } = useOrganizerSelectedEvent();
      const shown = ['picker', String(eventsError)].join(' ');
      return <button onClick={() => void refetchOrg()}>{shown}</button>;
    };
    await openScreen({ page: <Probe />, others: EVENT_READ }, {});
    expect(text()).toContain('picker null');
    const server = globalThis.fetch;
    vi.stubGlobal('fetch', async (input: string) => {
      if (down && input.endsWith(ORG_READ)) throw new TypeError('network down');
      return server(input);
    });
    down = true;
    await press('picker');
    expect(text()).toContain('picker null');
  });
});
