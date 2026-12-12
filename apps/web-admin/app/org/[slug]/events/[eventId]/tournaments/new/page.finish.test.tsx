import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type OpenedPage } from '../../archived-page.fixtures';
import { TOURNAMENT_READS, button } from '../[tournamentId]/settings/page.fixtures';
import NewTournamentPage from './page';

/**
 * The end of the Tournament wizard: its last button opens the Tournament's settings, which hold the
 * rest (decision 6). It says one thing (quick win O14): saved as a draft, published, or saved as a
 * draft and NOT published, with the reason. After a refused publish it once showed a red "could not
 * reach the server" AND a green "Tournament saved.".
 */
const NAVIGATION = vi.hoisted(() => ({ left: [] as string[] }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: (to: string) => NAVIGATION.left.push(to) }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams('id=t-1&step=3'),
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

const SETTINGS = '/org/org/events/ev1/tournaments/t-1/settings';

let page: OpenedPage;
afterEach(() => page.unmount());

/** Opens the last step; a publish answers once `publish` does, the step's own save is taken. */
async function openLastStep(
  publish: () => Promise<unknown> = async () => ({ ok: true, data: {} }),
) {
  NAVIGATION.left = [];
  page = await openEventPage(
    <NewTournamentPage />,
    {
      ...TOURNAMENT_READS,
      [`/api/v1/events/${EVENT_ID}`]: { id: EVENT_ID, name: 'Open 2026', status: 'running' },
    },
    { 'PATCH /api/v1/tournaments/t-1': {} },
  );
  const served = vi.mocked(apiRequest).getMockImplementation()!;
  vi.mocked(apiRequest).mockImplementation(async (base, path, init) =>
    (init?.body as { status?: string } | undefined)?.status === 'published'
      ? ((await publish()) as never)
      : served(base, path, init),
  );
}
const publishBox = () =>
  [...document.body.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].pop()!;
const toasts = () =>
  [...document.body.querySelectorAll('[role="status"], [role="alert"]')]
    .map((n) => n.textContent)
    .join(' | ');
const publishes = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.filter(([, , init]) => (init?.body as { status?: string })?.status === 'published');
async function tap(target: HTMLElement) {
  await act(async () => target.click());
  await page.settle();
}

describe('the end of the Tournament wizard', () => {
  it('with no publish says the Tournament is a draft, and opens its settings', async () => {
    await openLastStep();
    await tap(button('Finish'));
    expect(publishes()).toHaveLength(0);
    expect(toasts()).toContain('Tournament saved as a draft.');
    expect(NAVIGATION.left).toEqual([SETTINGS]);
  });

  it('a publish that lands says so', async () => {
    await openLastStep();
    await tap(publishBox());
    await tap(button('Finish'));
    expect(toasts()).toContain('Tournament saved and published.');
    expect(NAVIGATION.left).toEqual([SETTINGS]);
  });

  it('a refused publish says "saved as a draft, not published", and nothing green', async () => {
    await openLastStep(async () => ({ ok: false, kind: 'network' }));
    await tap(publishBox());
    await tap(button('Finish'));
    expect(toasts()).toContain('Saved as a draft, not published.');
    expect(toasts()).not.toContain('Tournament saved');
    expect(NAVIGATION.left).toEqual([SETTINGS]);
  });

  it('holds the button while the publish is out: one click, one publish (review m5)', async () => {
    let land!: () => void;
    const held = new Promise<void>((resolve) => (land = resolve));
    await openLastStep(() => held.then(() => ({ ok: true, data: {} })));
    await tap(publishBox());
    await tap(button('Finish'));
    expect(button('Saving...').disabled).toBe(true);
    await tap(button('Saving...'));
    expect(publishes()).toHaveLength(1);
    expect(NAVIGATION.left).toEqual([]);
    await act(async () => land());
    await page.settle();
    expect(NAVIGATION.left).toEqual([SETTINGS]);
  });
});
