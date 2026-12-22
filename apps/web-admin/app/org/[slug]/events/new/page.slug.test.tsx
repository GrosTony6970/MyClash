import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { openEventPage, refused, type, type OpenedPage } from '../[eventId]/archived-page.fixtures';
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

  it('keeps an accented letter typed in the address box as its plain letter', async () => {
    page = await openEventPage(<NewEventPage />, { '/api/v1/organizations/org-1/venues': [] });
    act(() => type(byId<HTMLInputElement>('wizard-event-slug'), 'Épée Lyon'));
    expect(byId<HTMLInputElement>('wizard-event-slug').value).toBe('epee-lyon');
  });
});

const byTestId = (id: string) => document.body.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
function buttonNamed(label: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  if (!found) throw new Error(`no "${label}" button`);
  return found;
}
async function click(target: HTMLElement) {
  await act(async () => target.click());
  await page.settle();
}

describe('an address another Event uses', () => {
  it('says so in the reader’s words, with the free one the server suggests', async () => {
    const taken = refused({
      ok: false,
      kind: 'http',
      status: 409,
      detail: 'Another Event already uses the web address "open-2027". Try "open-2027-club".',
      validationErrors: null,
      code: 'event_slug_taken',
      details: { suggestion: 'open-2027-club' },
    });
    page = await openEventPage(
      <NewEventPage />,
      { '/api/v1/organizations/org-1/venues': [] },
      { 'POST /api/v1/organizations/org-1/events': taken },
    );
    act(() => type(byId<HTMLInputElement>('wizard-event-name'), 'Open 2027'));
    await click(byId('wizard-start-date'));
    await click(buttonNamed('10'));
    await click(byTestId('wizard-next'));
    act(() => type(byId<HTMLInputElement>('wizard-venue-name'), 'Gymnase'));
    await click(byTestId('wizard-next'));
    await click(byTestId('wizard-next'));
    await click(byTestId('wizard-create'));

    expect(document.body.querySelector('[role="alert"]')?.textContent).toBe(
      'Another event already uses this web address. Try "open-2027-club".',
    );
  });
});
