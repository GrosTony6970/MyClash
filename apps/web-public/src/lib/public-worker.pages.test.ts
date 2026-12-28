import { globSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PAGES_CACHE, online, publicWorker, wholePage } from './public-worker.fixtures';

/**
 * Every page of the app, and what the worker does with it (spec, "Which pages are kept"). A new page file
 * makes this red until somebody says here what it does with no network.
 */
const GROUPS = {
  kept: [
    '/',
    '/e/[eventSlug]',
    '/e/[eventSlug]/home',
    '/e/[eventSlug]/my-schedule',
    '/e/[eventSlug]/participants',
    '/e/[eventSlug]/pass',
    '/e/[eventSlug]/photos',
    '/e/[eventSlug]/schedule/tournaments',
    '/e/[eventSlug]/schedule/workshops',
    '/e/[eventSlug]/t/[tournamentSlug]',
    '/e/[eventSlug]/t/[tournamentSlug]/stats',
    '/e/[eventSlug]/t/[tournamentSlug]/team/[teamSlug]',
    '/e/[eventSlug]/tournaments',
    '/e/[eventSlug]/workshops',
    '/me/events/[eventSlug]',
    '/me/events/[eventSlug]/schedule',
  ],
  untouched: [
    '/e/[eventSlug]/lice/[liceName]/display',
    '/e/[eventSlug]/match/[matchId]/display',
    '/oauth/consent',
  ],
  online: [
    '/auth/choose-password',
    '/auth/oauth/callback',
    '/auth/signed-in',
    '/clubs/[slug]',
    '/e/[eventSlug]/claim',
    '/e/[eventSlug]/display',
    '/e/[eventSlug]/feedback',
    '/e/[eventSlug]/lice/[liceName]',
    '/e/[eventSlug]/live',
    '/e/[eventSlug]/match/[matchId]',
    '/e/[eventSlug]/people',
    '/e/[eventSlug]/people/[personId]',
    '/e/[eventSlug]/photos/send',
    '/e/[eventSlug]/w/[workshopSlug]',
    '/fighters',
    '/fighters/[slug]',
    '/leagues',
    '/leagues/[slug]',
    '/login',
    '/me',
    '/me/claim-confirm',
    '/me/events',
    '/me/events/[eventSlug]/photos',
    '/me/events/[eventSlug]/recap',
    '/me/events/[eventSlug]/t/[tournamentSlug]',
    '/me/events/[eventSlug]/workshops',
    '/me/fightbook',
    '/me/fighter',
    '/me/follows',
    '/me/instructor',
    '/me/leagues',
    '/me/leagues/[slug]',
    '/me/notifications',
    '/me/profile',
    '/me/referee',
    '/me/security',
    '/me/settings',
    '/notifications',
    '/o/[slug]',
    '/offline',
    '/organisers',
    '/profile/fighter',
    '/profile/referee',
    '/reset-password',
  ],
};
const APP = join(__dirname, '..', '..', 'app');
const files = () =>
  globSync('**/page.tsx', { cwd: APP }).map((file) => {
    const route = file.replaceAll('\\', '/').replace(/\/?page\.tsx$/, '');
    // A `(group)` folder is no part of the address.
    return `/${route.replace(/\/?\([^)]+\)/g, '')}`;
  });

describe('every page of the app', () => {
  it('is in one group, and no group names a page that is gone', () => {
    expect(files().sort()).toEqual(Object.values(GROUPS).flat().sort());
  });

  it.each(Object.entries(GROUPS))('%s: the worker says the same', (group, routes) => {
    const { groupOf } = publicWorker();
    for (const route of routes) expect(groupOf(route.replace(/[[\]]/g, '')), route).toBe(group);
  });
});

it.each(['/e/fal/t/l/new', '/e/fal/new', '/new', '/me/events/fal/new', '/e/fal/t/l/team/x/new'])(
  '%s, which nobody listed, needs the network: a new page is never kept by accident',
  (path) => expect(publicWorker().groupOf(path)).toBe('online'),
);

describe('the Event`s pages with no network', () => {
  let worker: ReturnType<typeof publicWorker>;
  beforeEach(async () => {
    worker = publicWorker();
    online(worker);
    await worker.install();
  });
  afterEach(() => vi.useRealTimers());
  const open = async (path: string) => {
    const answer = await worker.ask(path)!;
    const text = await answer.text();
    await worker.settled();
    return { text, to: answer.headers.get('location') };
  };
  const kept = () => [...(worker.stores.get(PAGES_CACHE)?.keys() ?? [])].sort();

  it('an Event`s own address leads to its home at once, whatever the network does', async () => {
    worker.network.set('/e/fal/home', wholePage('the home'));
    await open('/e/fal/home');
    worker.network.set('/e/fal', () => new Promise<Response>(() => undefined));
    const { to } = await open('/e/fal');
    expect(new URL(to!).pathname).toBe('/e/fal/home');
    worker.network.clear();
    expect((await open('/e/fal/home')).text).toContain('the home');
  });

  it('a link with a mark of its own is the page: /e/fal/home?utm=mail', async () => {
    worker.network.set('/e/fal/home', wholePage('the home'));
    await open('/e/fal/home');
    worker.network.clear();
    expect((await open('/e/fal/home?utm=mail')).text).toContain('the home');
  });

  it('each tab of the list of Events is a page of its own, and nothing else of the address counts', async () => {
    worker.network.set('/', wholePage('the Events'));
    worker.network.set('/?tab=leagues', wholePage('the leagues'));
    worker.network.set('/?tab=leagues&utm=mail', wholePage('the leagues'));
    await open('/');
    await open('/?tab=leagues&utm=mail');
    await worker.tell({ type: 'keep', path: '/?tab=leagues' });
    expect(kept()).toEqual(['/', '/?tab=leagues']);
    worker.network.clear();
    expect((await open('/?tab=leagues')).text).toContain('the leagues');
    expect((await open('/?utm=mail')).text).toContain('the Events');
  });

  it('a slow answer never takes the place of a page asked after it', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_000 });
    let come: (answer: Response) => void = () => undefined;
    worker.network.set('/e/fal/home', () => new Promise<Response>((done) => (come = done)));
    const slow = worker.ask('/e/fal/home')!;
    vi.setSystemTime(2_000);
    worker.network.set('/e/fal/home', wholePage('the later one'));
    const later = await worker.ask('/e/fal/home')!;
    await later.text();
    await vi.waitFor(() => expect(kept()).toEqual(['/e/fal/home']));
    come(wholePage('the slow one')());
    await slow;
    await worker.settled();
    worker.network.clear();
    const { text } = await open('/e/fal/home');
    expect(text).toContain('the later one');
    // Its age is when it was asked for.
    expect(text).toContain('data-kept-at="2000"');
  });

  it('a person who leaves while her page is waited for: her copy is not shown', async () => {
    worker.network.set('/me/events/fal', wholePage('hers'));
    await open('/me/events/fal');
    vi.useFakeTimers();
    worker.network.set('/me/events/fal', () => new Promise<Response>(() => undefined));
    const answer = worker.ask('/me/events/fal')!;
    await vi.advanceTimersByTimeAsync(1_000);
    await worker.tell({ type: 'forget' });
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await (await answer).text()).toContain('No network');
  });
});
