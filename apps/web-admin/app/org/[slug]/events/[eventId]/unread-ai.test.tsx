/**
 * The AI screens of an Event, a read of theirs refused (review of 2026-12-25): they said "configure an
 * AI key" to a club that has one, "no conversations yet", and showed the default rule of access as
 * the saved one.
 */
import type { ReactNode } from 'react';
import { act } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import {
  buttons,
  describeUnread,
  openScreen,
  press,
  settle,
  text,
  type UnreadScreen,
} from '../../unread-screens.fixtures';
import EventAIAssistantPage from './ai-assistant/page';
import { API, FAILED_READ, ORG_READ, type } from './archived-page.fixtures';
import EventChatPage from './chat/page';
import { TournamentQueryPanel } from './TournamentQueryPanel';

vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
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
const TOURNAMENTS = `${EVENT}/tournaments`;
const LONGSWORD = { id: 't-1', name: 'Longsword', status: 'draft' };
const AI_KEY = '/api/v1/organizations/org-1/ai-settings';
const DRAFTS = `${EVENT}/ai-assistant/drafts`;
const DRAFT = {
  ...{ id: 'd-1', tournamentId: null, draftType: 'pool_plan', prompt: '', summary: '' },
  ...{ proposedActions: [], readable: [], validationState: { ok: true }, status: 'ready' },
};
const ASSISTANT_READS = {
  ...EVENT_READ,
  ...{ [AI_KEY]: { hasKey: true }, [TOURNAMENTS]: [LONGSWORD], [DRAFTS]: [] },
};
const CHATS = `${EVENT}/chat/conversations`;
const chat = (id: string, content: string) => ({
  ...{ id, eventId: 'ev1', tournamentId: null, title: id },
  messages: [{ id: `m-${id}`, role: 'assistant', content, toolCalls: [], proposal: null }],
});
const CHAT_READS = { ...EVENT_READ, [AI_KEY]: { hasKey: true }, [CHATS]: [] };
const QUERY = '/api/v1/tournaments/t-1/query';
const RULE = { accessPolicy: 'anyone_with_tournament_access', rateLimitPerHour: 7 };
const questions = (
  <TournamentQueryPanel
    apiUrl={API}
    tournaments={[LONGSWORD, { id: 't-2', name: 'Sabre' }]}
    readOnly={false}
  />
);

const SCREENS: UnreadScreen[] = [
  {
    name: 'the drafts of the assistant',
    page: <EventAIAssistantPage />,
    read: DRAFTS,
    empty: [],
    none: 'No assistant drafts yet.',
    answer: [DRAFT],
    shows: 'Ready',
    others: ASSISTANT_READS,
  },
  {
    name: 'the conversations of the chat',
    page: <EventChatPage />,
    read: CHATS,
    empty: [],
    none: 'No conversations yet.',
    answer: [{ id: 'Pools', title: 'Pools' }],
    shows: 'Two pools of six',
    others: { ...CHAT_READS, [`${CHATS}/Pools`]: chat('Pools', 'Two pools of six') },
  },
  {
    name: 'one conversation of the chat',
    page: <EventChatPage />,
    read: `${CHATS}/Pools`,
    empty: { ...chat('Pools', ''), messages: [] },
    none: 'Ask a question or request an action to get started.',
    answer: chat('Pools', 'Two pools of six'),
    shows: 'Two pools of six',
    others: { ...CHAT_READS, [CHATS]: [{ id: 'Pools', title: 'Pools' }] },
  },
  {
    name: 'the questions asked on a Tournament',
    page: questions,
    read: `${QUERY}/history`,
    empty: { queries: [] },
    none: 'No queries yet.',
    answer: { queries: [{ question: 'Who leads?', summary: null, cost_eur: 0, created_at: '' }] },
    shows: 'Who leads?',
    others: { ...EVENT_READ, [`${QUERY}/settings`]: RULE },
  },
];

describeUnread(SCREENS);

describe('the AI key of the club, not read', () => {
  const fill = (selector: string) =>
    act(async () => type(document.querySelector<HTMLTextAreaElement>(selector)!, 'Two pools'));

  const DISABLED = 'Organizer AI is disabled until';
  const NO_KEY = 'Configure an AI provider key';
  it('is asked for when there is none, on both screens', async () => {
    await openScreen(
      { page: <EventAIAssistantPage />, others: ASSISTANT_READS },
      { [AI_KEY]: null },
    );
    expect(text()).toContain(DISABLED);
    await openScreen({ page: <EventChatPage />, others: CHAT_READS }, { [AI_KEY]: null });
    expect(text()).toContain(NO_KEY);
  });

  it.each([
    ['assistant', <EventAIAssistantPage key="a" />, ASSISTANT_READS, 'Create draft', DISABLED],
    ['chat', <EventChatPage key="c" />, CHAT_READS, 'Send', NO_KEY],
  ])('%s: nothing is sent before it is, and it is once Retry reads it', async (...row) => {
    const [, page, others, label, none] = row;
    let down = true;
    await openScreen({ page, others }, { [AI_KEY]: () => (down ? FAILED_READ : { hasKey: true }) });
    expect(text()).not.toContain(none);
    await fill('textarea');
    expect(buttons(label)[0]!.disabled).toBe(true);
    down = false;
    await press('Retry');
    expect(buttons(label)[0]!.disabled).toBe(false);
  });

  it('nor when the club itself is not read', async () => {
    await openScreen(
      { page: <EventAIAssistantPage />, others: ASSISTANT_READS },
      { [ORG_READ]: FAILED_READ },
    );
    expect(text()).not.toContain(DISABLED);
    expect(buttons('Retry')).toHaveLength(1);
  });
});

describe('a conversation that was not opened', () => {
  it("never shows the last one's messages, and takes no message", async () => {
    await openScreen(
      {
        page: <EventChatPage />,
        others: {
          ...CHAT_READS,
          [CHATS]: [
            { id: 'Pools', title: 'Pools' },
            { id: 'Bracket', title: 'Bracket' },
          ],
          [`${CHATS}/Pools`]: chat('Pools', 'Two pools of six'),
        },
      },
      { [`${CHATS}/Bracket`]: FAILED_READ },
    );
    expect(text()).toContain('Two pools of six');
    await press('Bracket');
    expect(text()).not.toContain('Two pools of six');
    await act(async () => type(document.querySelector('textarea')!, 'And now?'));
    expect(buttons('Send')[0]!.disabled).toBe(true);
    await press('New conversation');
    expect(buttons('Send')[0]!.disabled).toBe(false);
  });
});

describe('who may ask on a Tournament, not read', () => {
  const rule = () => document.querySelector<HTMLSelectElement>('#queryAccessPolicy')?.value;

  it('is not shown as the default, nor as the rule of the Tournament before', async () => {
    let down = true;
    await openScreen(
      { page: questions, others: EVENT_READ },
      {
        [`${QUERY}/history`]: { queries: [] },
        [`${QUERY}/settings`]: RULE,
        '/api/v1/tournaments/t-2/query/history': { queries: [] },
        '/api/v1/tournaments/t-2/query/settings': () =>
          down ? FAILED_READ : { ...RULE, accessPolicy: 'organizers_head_judges' },
      },
    );
    expect(rule()).toBe('anyone_with_tournament_access');
    await act(async () =>
      type(document.querySelector<HTMLSelectElement>('#queryTournament')!, 't-2'),
    );
    await settle();
    expect(rule()).toBeUndefined();
    expect(buttons('Save')).toEqual([]);
    down = false;
    await press('Retry');
    expect(rule()).toBe('organizers_head_judges');
  });
});
