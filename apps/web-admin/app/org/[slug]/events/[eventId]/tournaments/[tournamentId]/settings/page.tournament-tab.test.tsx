import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { type } from '../../../archived-page.fixtures';
import { button } from './page.fixtures';
import { openTab, type OpenedTab } from './page.rules.fixtures';

/**
 * The Tournament tab holds what makes a Tournament itself (wizard plan, A3 and decision 22): the
 * colour, which only the wizard could set, and the logo, which sat on the scoring tab. Marie's
 * Longsword Open is amber; she makes it teal.
 */
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1', tournamentId: 't-1' }),
  useRouter: () => ({ replace: () => undefined, push: () => undefined }),
  usePathname: () => '/org/org/events/ev1/tournaments/t-1/settings',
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

let opened: OpenedTab;
afterEach(() => opened.page.unmount());

const colour = () =>
  document.body.querySelector<HTMLSelectElement>('select[aria-label="Tournament color"]')!;
const hasLogo = () => document.body.textContent?.includes('Replace logo') ?? false;

describe('the Tournament tab', () => {
  it('shows the stored colour, and its Save sends a change of it', async () => {
    opened = await openTab('tournament', { row: { color: 'amber' } });
    expect(colour().value).toBe('amber');

    await act(async () => type(colour(), 'teal'));
    await act(async () => button('Save changes').click());
    await opened.page.settle();

    expect(opened.saved).toEqual([expect.objectContaining({ color: 'teal' })]);
  });

  it('holds the logo; the scoring pad tab no longer does', async () => {
    opened = await openTab('tournament');
    expect(hasLogo()).toBe(true);
    opened.page.unmount();
    opened = await openTab('scoring-pad');
    expect(hasLogo()).toBe(false);
  });
});
