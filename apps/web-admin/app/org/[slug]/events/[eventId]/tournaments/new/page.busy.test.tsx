import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { EVENT_ID, openEventPage, type, type OpenedPage } from '../../archived-page.fixtures';
import {
  button,
  isClosed,
  TOURNAMENT_READS,
  TOURNAMENT_ROW,
} from '../[tournamentId]/settings/page.fixtures';
import { control } from '../[tournamentId]/settings/page.rules.fixtures';
import NewTournamentPage from './page';

/**
 * A step of the wizard while its save is out. It used to stay open: a name corrected after Next was
 * gone when the next step opened, a Finish pressed beside a ruleset move wrote the dropped edits
 * onto the new ruleset, and a step left meanwhile opened another one on its answer. The step and
 * every way to another one close until the answer lands.
 */
const NAVIGATION = vi.hoisted(() => ({ search: '', left: [] as string[] }));
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'org', eventId: 'ev1' }),
  useRouter: () => ({ replace: () => undefined, push: (to: string) => NAVIGATION.left.push(to) }),
  usePathname: () => '/org/org/events/ev1/tournaments/new',
  useSearchParams: () => new URLSearchParams(NAVIGATION.search),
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

const TOURNAMENT = '/api/v1/tournaments/t-1';

let page: OpenedPage;
/** Lets the held save be answered. */
let land: () => Promise<void>;
afterEach(() => page.unmount());

/** Opens the wizard at `search`; every save waits for `land`. */
async function openHeld(search: string) {
  NAVIGATION.search = search;
  NAVIGATION.left = [];
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const answer = () => held.then(() => ({ ...TOURNAMENT_ROW, id: 't-1' }));
  page = await openEventPage(<NewTournamentPage />, TOURNAMENT_READS, {
    [`POST /api/v1/events/${EVENT_ID}/tournaments`]: answer,
    [`PATCH ${TOURNAMENT}`]: answer,
    [`PUT ${TOURNAMENT}/phase-venues`]: answer,
  });
  land = async () => {
    await act(async () => release());
    await page.settle();
  };
}
const step = () => document.body.querySelector('[aria-current="step"]')?.textContent;
const press = (label: string) => act(async () => button(label).click());
const saves = () => vi.mocked(apiRequest).mock.calls.filter(([, , init]) => init?.method).length;

describe('a step whose save is out', () => {
  it('1: its fields and Cancel are closed, then the next step opens', async () => {
    await openHeld('');
    await act(async () => type(control('Name'), 'Sabre'));
    await press('Next');
    expect(isClosed(control('Name'))).toBe(true);
    expect(isClosed(button('Cancel'))).toBe(true);
    await land();
    expect(step()).toBe('2/3Format');
    expect(isClosed(button('Cancel'))).toBe(false);
  });

  it('2: its picks, Back and the passed steps are closed', async () => {
    await openHeld('id=t-1&step=2');
    await press('Next');
    expect(isClosed(control('Pools venue'))).toBe(true);
    expect(isClosed(button('Back'))).toBe(true);
    expect(isClosed(button('1/3Tournament'))).toBe(true);
    await land();
    expect(step()).toBe('3/3Match rules');
    expect(isClosed(button('Back'))).toBe(false);
  });

  it('3: a ruleset move closes Finish too, so no save goes beside it', async () => {
    await openHeld('id=t-1&step=3');
    await act(async () => type(control('Ruleset'), 'Generic_PointsCap:1.0.0'));
    expect(isClosed(control('Point cap'))).toBe(true);
    expect(isClosed(button('Saving...'))).toBe(true);
    await press('Saving...');
    expect(saves()).toBe(1);
    await land();
    expect(isClosed(button('Finish'))).toBe(false);
  });

  it('left by a link: its answer opens nothing, and leaves the address of the page alone', async () => {
    // The answer makes the closed page read the Event list again. That read once went to the real
    // network, and its failure landed after the test file had ended.
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('real network'));
    await openHeld('');
    await act(async () => type(control('Name'), 'Sabre'));
    await press('Next');
    page.unmount();
    window.history.replaceState(null, '', '/org/org/events/ev1/persons');
    await land();
    expect(window.location.search).toBe('');
    expect(network).not.toHaveBeenCalled();
  });
});
