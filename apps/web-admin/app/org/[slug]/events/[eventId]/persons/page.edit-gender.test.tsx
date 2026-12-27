import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type OpenedPage } from '../archived-page.fixtures';
import PersonsPage from './page';

/**
 * Slice 7b: Marc opens Yann's entry to fix his club. The entry says "man". The edit window opens
 * with "Man" chosen, so a save that does not touch the select sends Yann's gender back as it was.
 * An empty select there would clear it at the next save.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/club/events/ev1/persons',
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

const YANN = {
  id: 'p-1',
  givenName: 'Yann',
  familyName: 'Morel',
  email: null,
  hemaRatingsId: null,
  clubId: null,
  clubLabel: null,
  claimStatus: 'unclaimed',
  globalPersonId: null,
  claimedByUserId: null,
  genderCategory: 'man',
};
const READS = {
  '/api/v1/events/ev1': { id: 'ev1', name: 'Open 2026', status: 'running' },
  '/api/v1/events/ev1/persons': [YANN],
  '/api/v1/events/ev1/registrations': [],
  '/api/v1/events/ev1/tournaments': [],
  '/api/v1/events/ev1/referees': [],
  '/api/v1/events/ev1/instructors': [],
  '/api/v1/events/ev1/presentation-texts': [],
};

let page: OpenedPage;
afterEach(() => page.unmount());

describe("the edit window of Yann's entry", () => {
  it('opens with the gender the entry holds', async () => {
    page = await openEventPage(<PersonsPage />, READS);
    const edit = [...document.body.querySelectorAll('button')].find(
      (button) => button.textContent === 'Edit',
    )!;
    await act(async () => edit.click());
    const select = document.body.querySelector<HTMLSelectElement>(
      '[role="dialog"] select[data-testid="person-gender"]',
    )!;
    expect(select.value).toBe('man');
    expect(select.selectedOptions[0]!.textContent).toBe('Man');
  });
});
