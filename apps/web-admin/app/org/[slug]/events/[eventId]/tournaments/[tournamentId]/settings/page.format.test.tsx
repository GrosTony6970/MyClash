import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as ApiClient from '@myclash/api-client';
import { FAILED_READ, type } from '../../../archived-page.fixtures';
import { button, isClosed } from './page.fixtures';
import { control, openTab, TOURNAMENT, type OpenedTab } from './page.rules.fixtures';

/**
 * The venue of each phase on the Format tab. A failed read used to show three empty picks and a
 * live Save: one press wrote "none" over the venues the Tournament had. It now says the read failed,
 * offers a Retry, and closes the Save.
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

const PHASE_VENUES = `${TOURNAMENT}/phase-venues`;
const VENUES = '/api/v1/events/ev1/venues';
const STORED = { pools: [{ round: 1, venue: { id: 'v-1' } }], swiss: null, bracket: { id: 'v-2' } };
const LOAD_ERROR = 'Could not load venues.';
const alert = () => document.body.querySelector('[role="alert"]')?.textContent ?? '';
async function tap(label: string) {
  await act(async () => button(label).click());
  await opened.page.settle();
}

describe('the venues of a Tournament’s phases', () => {
  it('shows the stored venues, and a Save sends the three picks', async () => {
    opened = await openTab('format', { reads: { [PHASE_VENUES]: STORED } });
    expect(control('Pools venue').value).toBe('v-1');
    // S3: Pools then single elimination has no Swiss: no pick, and its stored venue goes back as is.
    expect(document.body.textContent).not.toContain('Swiss rounds venue');
    expect(control('Bracket venue').value).toBe('v-2');

    await act(async () => type(control('Pools venue'), 'v-2'));
    await tap('Save changes');
    expect(opened.saved).toEqual([
      { pools: [{ round: 1, venueId: 'v-2' }], swiss: null, bracket: 'v-2' },
    ]);
  });

  // Named in the S3 build: a venue stored for a phase the format hides offered its "Move now".
  it('"Move now" offers only the phases the format shows', async () => {
    const swissToo = { ...STORED, swiss: { id: 'v-1' } };
    opened = await openTab('format', { reads: { [PHASE_VENUES]: swissToo } });
    const text = document.body.textContent ?? '';
    expect(text).toContain('Move pool matches now');
    expect(text).toContain('Move bracket matches now');
    expect(text).not.toContain('Move Swiss matches now');
  });

  it.each([
    ['the phases’ venues', PHASE_VENUES],
    ['the Event’s venues', VENUES],
  ])('a failed read of %s is said, with a Retry and no Save', async (_, path) => {
    let failing = true;
    const answer = path === VENUES ? [{ id: 'v-1', name: 'Hall A' }] : STORED;
    opened = await openTab('format', {
      reads: { [PHASE_VENUES]: STORED, [path]: () => (failing ? FAILED_READ : answer) },
    });
    expect(alert()).toContain(LOAD_ERROR);
    expect(isClosed(button('Save changes'))).toBe(true);
    expect(document.body.textContent).not.toContain('Pools venue');

    failing = false;
    await tap('Retry');
    expect(alert()).toBe('');
    expect(control('Pools venue').value).toBe('v-1');
    expect(isClosed(button('Save changes'))).toBe(false);
  });

  it('a refused Save keeps the pick unsaved: leaving asks first', async () => {
    opened = await openTab('format', { reads: { [PHASE_VENUES]: STORED } });
    const served = vi.mocked(ApiClient.apiRequest).getMockImplementation()!;
    vi.mocked(ApiClient.apiRequest).mockImplementation(async (base, path, init) =>
      init?.method === 'PUT' ? ({ ok: false, kind: 'network' } as never) : served(base, path, init),
    );
    await act(async () => type(control('Pools venue'), 'v-2'));
    await tap('Save changes');
    await tap('Tournament');
    expect(document.body.querySelector('[role="dialog"]')?.textContent).toContain(
      'Leave without saving?',
    );
  });
});
