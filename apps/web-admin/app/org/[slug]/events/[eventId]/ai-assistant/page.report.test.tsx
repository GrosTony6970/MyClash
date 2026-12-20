import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DraftReport, ReadableDraftAction } from '@myclash/types';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import {
  DRAFT_ID,
  DRAFT_READ,
  DRAFTS_READ,
  draftOf,
  OLDER_DRAFT_ID,
  POOLS,
} from './draft.fixtures';
import EventAIAssistantPage from './page';

/**
 * Apply of a people draft answers what it did, person by person (slice S6, ruling 1061.6): the page
 * shows it beside "Draft applied.", and drops it with that sentence when another draft is opened.
 */
const nav = vi.hoisted(() => ({ search: '', replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: nav.replace, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/ai-assistant',
  useSearchParams: () => new URLSearchParams(nav.search),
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

const PEOPLE: ReadableDraftAction = {
  kind: 'add_people',
  people: [
    { name: 'Léa Martin', hasEmail: true },
    { name: 'Tom Roux', hasEmail: false },
  ],
  skipped: [],
  newClubs: [],
  knownClubs: [],
};
const REPORT: DraftReport = { done: ['Léa Martin'], skipped: [], notSaved: ['Tom Roux'] };
const ADDED = '1 person added.';
const NOT_SAVED = 'Could not be saved, ask for them again in a new draft: Tom Roux';

const text = () => document.body.textContent ?? '';
const press = async (name: string) =>
  act(async () =>
    [...document.body.querySelectorAll('button')].find((b) => b.textContent === name)?.click(),
  );

/** The page with the people draft open, whose Apply answers `body`. */
const opened = (body: unknown, draft = draftOf([PEOPLE], { draftType: 'people_add' })) =>
  openEventPage(
    <EventAIAssistantPage />,
    {
      '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'published' },
      '/api/v1/organizations/org-1/ai-settings': { provider: 'anthropic' },
      '/api/v1/events/ev1/tournaments': [],
      [DRAFTS_READ]: [draftOf([POOLS], { id: OLDER_DRAFT_ID })],
      [DRAFT_READ]: draft,
    },
    { [`POST ${DRAFT_READ}/apply`]: body },
  );

let page: OpenedPage;
beforeEach(() => {
  nav.search = `draft=${DRAFT_ID}`;
});
afterEach(() => page.unmount());

describe('the report of an applied people draft', () => {
  it('shows beside "Draft applied.", aloud, until another draft is opened', async () => {
    page = await opened({ id: DRAFT_ID, status: 'applied', report: REPORT });
    expect(text()).not.toContain(ADDED);

    await press('Apply');
    await page.settle();
    expect(text()).toContain('Draft applied.');
    const aloud = [...document.body.querySelectorAll('[role="status"]')].map((e) => e.textContent);
    expect(aloud).toContain(`${ADDED}${NOT_SAVED}`);

    await press('Pool planReady');
    expect(text()).not.toContain(ADDED);
    expect(text()).not.toContain('Draft applied.');
  });

  it('says "registered", never "added", for people registered in a Tournament', async () => {
    const register: ReadableDraftAction = {
      kind: 'register',
      tournament: 'Longsword Open',
      entrants: [{ name: 'Léa Martin' }],
      skipped: [],
      placesLeft: null,
      bracketMade: false,
      poolsMade: false,
    };
    page = await opened(
      { id: DRAFT_ID, status: 'applied', report: REPORT },
      draftOf([register], { draftType: 'registrations_add' }),
    );
    await press('Apply');
    await page.settle();
    expect(text()).toContain('1 person registered.');
    expect(text()).not.toContain('added.');
  });

  it('shows nothing for a draft of another kind, which answers no report', async () => {
    page = await opened({ id: DRAFT_ID, status: 'applied', appliedResults: [] });
    await press('Apply');
    await page.settle();
    expect(text()).toContain('Draft applied.');
    expect(text()).not.toContain('added.');
  });
});
