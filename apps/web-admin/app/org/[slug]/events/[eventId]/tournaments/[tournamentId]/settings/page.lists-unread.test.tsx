import { act, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { API, FAILED_READ, refused } from '../../../archived-page.fixtures';
import { TOURNAMENT_ID, TOURNAMENT_READS } from './page.fixtures';
import { openTab, type OpenedTab } from './page.rules.fixtures';

/**
 * The lists a settings tab picks from, not read: the weapons, the rulesets, the penalties. A picker
 * then offered only "None" or the one in use, and "No penalty ruleset entries" was said of a list
 * nobody had read. Each says what failed, and Retry brings the list.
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

const PENALTIES = `/api/v1/tournaments/${TOURNAMENT_ID}/penalty-ruleset`;
const CLUB_PENALTIES = '/api/v1/organizations/org-1/penalty-rulesets';
const RULESETS = '/api/v1/rulesets/for-event/ev1';
const WEAPONS = '/api/v1/weapons?active=true';
/** The built-in rulesets, which any login may read. */
const CODED = { '/api/v1/rulesets': [{ code: 'TF_v1', version: '1.0.0', label: 'TF v1' }] };

let opened: OpenedTab;
afterEach(() => opened.page.unmount());

const alerts = () =>
  [...document.body.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);
const options = () => [...document.body.querySelectorAll('option')].map((o) => o.textContent);

/** Retry, with the raw reads (the weapons, the rulesets) answered from now on. */
async function retry() {
  const down = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
    const path = String(input).replace(API, '');
    if (path !== WEAPONS && path !== RULESETS) return down(input, init);
    return new Response(JSON.stringify(TOURNAMENT_READS[path]), { status: 200 });
  });
  const button = [...document.body.querySelectorAll('button')].find(
    (b) => b.textContent === 'Retry',
  )!;
  await act(async () => button.click());
  await opened.page.settle();
}

/** An answer that fails until it was asked once. */
const failsOnce = (path: string) => {
  let asked = 0;
  return () => (asked++ === 0 ? FAILED_READ : TOURNAMENT_READS[path]);
};

describe('a list of the settings that was not read', () => {
  it('the weapons: the picker says why it offers none', async () => {
    opened = await openTab('tournament', { reads: { [WEAPONS]: FAILED_READ } });
    expect(alerts()).toEqual(['Could not load the weapon list.Retry']);
    expect(options()).not.toContain('Sabre');
    await retry();
    expect(alerts()).toEqual([]);
    expect(options()).toContain('Sabre');
  });

  it("the Event's rulesets: the built-in ones stand in, and the tab says one may be missing", async () => {
    opened = await openTab('match-rules', { reads: { ...CODED, [RULESETS]: FAILED_READ } });
    expect(alerts()).toEqual([
      'Could not load all the rulesets. One may be missing from the lists below.Retry',
    ]);
    expect(options()).not.toContain('Points cap');
    await retry();
    expect(alerts()).toEqual([]);
    expect(options()).toContain('Points cap');
  });

  it("the club's penalty rulesets: the same", async () => {
    const reads = { [CLUB_PENALTIES]: failsOnce(CLUB_PENALTIES) };
    opened = await openTab('match-rules', { reads });
    expect(alerts()).toHaveLength(1);
    await retry();
    expect(alerts()).toEqual([]);
    expect(options()).toContain('House rules');
  });

  it('a list this login may not read is no failure', async () => {
    const forbidden = refused({
      ...{ ok: false, kind: 'unauthenticated', status: 403, detail: 'Forbidden' },
      ...{ code: null, details: null },
    } as Parameters<typeof refused>[0]);
    opened = await openTab('match-rules', { reads: { [CLUB_PENALTIES]: forbidden } });
    expect(alerts()).toEqual([]);
  });

  it('the penalties to pin: never "none found"', async () => {
    opened = await openTab('scoring-pad', { reads: { [PENALTIES]: failsOnce(PENALTIES) } });
    expect(alerts()).toEqual(['Could not load the penalties of this tournament.Retry']);
    expect(document.body.textContent).not.toContain('No penalty ruleset entries found');
    await retry();
    expect(alerts()).toEqual([]);
    expect(document.body.textContent).toContain('Late');
  });

  it('the penalties to pin, read and empty: "none found"', async () => {
    opened = await openTab('scoring-pad', { reads: { [PENALTIES]: {} } });
    expect(document.body.textContent).toContain('No penalty ruleset entries found');
  });
});
