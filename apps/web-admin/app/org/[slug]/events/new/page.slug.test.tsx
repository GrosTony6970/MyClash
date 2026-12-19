import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, type, type OpenedPage } from '../[eventId]/archived-page.fixtures';
import NewEventPage from './page';

/** The Event's web address on the new-Event form (slice S3, ruling 1052). */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'club' }),
  useRouter: () => ({ push: () => undefined, replace: () => undefined }),
  usePathname: () => '/org/club/events/new',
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

let page: OpenedPage;
afterEach(() => page.unmount());

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

describe('the address made from the name', () => {
  it('follows the name, accents dropped, up to the 100 characters the server takes', async () => {
    page = await openEventPage(<NewEventPage />, { '/api/v1/organizations/org-1/venues': [] });
    act(() => type(byId<HTMLInputElement>('wizard-event-name'), 'Tournoi d’Été — Lyon'));
    expect(byId<HTMLInputElement>('wizard-event-slug').value).toBe('tournoi-d-ete-lyon');

    act(() => type(byId<HTMLInputElement>('wizard-event-name'), `${'a'.repeat(99)} b`));
    expect(byId<HTMLInputElement>('wizard-event-slug').value).toBe('a'.repeat(99));
  });
});
