import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { getMessages } from '@myclash/i18n';
import { API, EVENT_ID, openEventPage, refused, type OpenedPage } from '../archived-page.fixtures';
import { DeleteParticipantModal } from './_components/DeleteParticipantModal';
import PersonsPage from './page';

/**
 * Paul directed three bouts on Saturday, then went home. Marie takes him off the referees in each of
 * the three ways this page has: his own window, a selection, a delete. He has refereed, so he stays
 * (ruling 1066), and each says it in her language, never the API's English. A locked board the same.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/persons',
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

const PAUL = {
  id: 'p-1',
  givenName: 'Paul',
  familyName: 'Roux',
  email: null,
  hemaRatingsId: null,
  clubId: null,
  clubLabel: null,
  claimStatus: 'unclaimed',
  globalPersonId: 'gp-1',
  claimedByUserId: null,
  genderCategory: null,
};
const READS = {
  '/api/v1/events/ev1': { id: EVENT_ID, name: 'Open 2026', status: 'running' },
  '/api/v1/events/ev1/persons': [PAUL],
  '/api/v1/events/ev1/registrations': [],
  '/api/v1/events/ev1/tournaments': [],
  '/api/v1/events/ev1/referees': [{ personId: 'gp-1' }],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/events/ev1/presentation-texts': [],
};
const refusal = (code: string) => ({
  ok: false as const,
  kind: 'http' as const,
  status: 409,
  detail: 'The API sentence',
  validationErrors: null,
  code,
  details: null,
});

let page: OpenedPage;
afterEach(() => page.unmount());

const button = (label: string, within: ParentNode = document.body) =>
  [...within.querySelectorAll('button')].find((b) => b.textContent === label)!;
const dialog = () => document.body.querySelector<HTMLElement>('[role="dialog"]')!;
const tap = async (control: HTMLElement) => {
  await act(async () => control.click());
  await page.settle();
};
const REMOVE = 'DELETE /api/v1/events/ev1/referees/gp-1';
const open = async (locale: 'en' | 'fr', code: string) => {
  const taken = { [REMOVE]: refused(refusal(code)), 'PATCH /api/v1/persons/p-1': PAUL };
  page = await openEventPage(<PersonsPage />, READS, taken, { locale });
};

const CASES = [
  ['en', 'referee_has_refereed', 'hasRefereed'],
  ['fr', 'referee_has_refereed', 'hasRefereed'],
  ['en', 'referee_board_locked', 'boardLocked'],
] as const;

describe('a referee who stays on the list', () => {
  it.each(CASES)('unticked in his own window (%s, %s)', async (locale, code, key) => {
    await open(locale, code);
    const words = getMessages(locale);
    await tap(button(words.actions.edit));
    const referee = [...dialog().querySelectorAll('label')].find(
      (label) => label.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked,
    )!;
    await tap(referee.querySelector('input')!);
    await tap([...dialog().querySelectorAll('button')].at(-1)!);
    expect(page.writes()).toContain(REMOVE);
    expect(document.body.textContent).toContain(words.organizer.refereeBoard[key]);
    expect(document.body.textContent).not.toContain('The API sentence');
  });

  it.each(CASES)('in a selection (%s, %s)', async (locale, code, key) => {
    await open(locale, code);
    const words = getMessages(locale);
    await tap(document.body.querySelector<HTMLElement>('tbody input[type="checkbox"]')!);
    await tap(button(words.organizer.persons.bulk.unregisterReferee));
    await tap([...dialog().querySelectorAll('button')].at(-1)!);
    expect(page.writes()).toEqual([REMOVE]);
    expect(document.body.textContent).toContain(words.organizer.refereeBoard[key]);
    expect(document.body.textContent).not.toContain('The API sentence');
  });

  it.each(CASES)('deleted from the Event (%s, %s)', async (locale, code, key) => {
    const onDeleted = vi.fn();
    const report = {
      personId: 'p-1',
      pools: [],
      bracketSlots: [],
      matchesAsFighter: [],
      matchesAsReferee: [],
      refereeAssignments: [],
      teamSeats: [],
      blockingMatches: [],
      hasBlockingMatch: false,
    };
    page = await openEventPage(
      <DeleteParticipantModal
        apiUrl={API}
        eventId={EVENT_ID}
        persons={[{ id: 'p-1', displayName: 'Paul Roux' }]}
        tournamentId={null}
        registrationsInScope={[]}
        onClose={() => undefined}
        onDeleted={onDeleted}
      />,
      { [`/api/v1/events/${EVENT_ID}/persons/p-1/assignments`]: report },
      {},
      { locale },
    );
    vi.mocked(apiRequest).mockResolvedValue(refusal(code));
    await tap([...dialog().querySelectorAll('button')].at(-1)!);
    expect(onDeleted).toHaveBeenCalledWith({
      succeeded: [],
      skipped: [{ name: 'Paul Roux', reason: getMessages(locale).organizer.refereeBoard[key] }],
    });
  });
});
