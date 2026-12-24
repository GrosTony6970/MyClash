// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetSchedules } from '../../../../src/components/me/schedule-copy';
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import EventPassPage from './page';

/** A pass is one person's door: it leaves the phone with that person. */
const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({
  useParams: () => ({ eventSlug: 'fal' }),
  usePathname: () => '/e/fal/pass',
  useRouter: () => router,
}));
const router = { replace };
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const KEY = 'mc_event_pass:fal';
const signedOut = () => new Response('{}', { status: 401 });
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  localStorage.clear();
  vi.unstubAllGlobals();
});
const open = () =>
  act(async () =>
    root.render(
      <I18nProvider locale="en">
        <EventPassPage />
      </I18nProvider>,
    ),
  );
const code = () => container.querySelector('svg');

describe('the pass on a phone that changes hands', () => {
  it('is gone for the next person: no QR code of the one before', async () => {
    localStorage.setItem(KEY, JSON.stringify({ token: 'of Anna', expiresAt: null }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => signedOut()),
    );
    forgetSchedules();
    await open();
    expect(code()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('stays for its own person', async () => {
    localStorage.setItem(KEY, JSON.stringify({ token: 'of Anna', expiresAt: null }));
    await open();
    expect(code()).not.toBeNull();
  });

  it.each([
    ['in this tab', () => forgetSchedules()],
    [
      'in another one, whose word has not come yet',
      () => localStorage.setItem('myclash:departed', 'x'),
    ],
  ])('issued while she left %s is neither kept nor shown', async (_where, leave) => {
    let land: (answer: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((done) => (land = done))),
    );
    await open();
    leave();
    await act(async () => land(new Response(JSON.stringify({ token: 'late', expiresAt: null }))));
    expect(code()).toBeNull();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('on screen goes when she leaves in another tab, and the next person is asked for', async () => {
    localStorage.setItem(KEY, JSON.stringify({ token: 'of Anna', expiresAt: null }));
    await open();
    expect(code()).not.toBeNull();
    let land: (answer: Response) => void = () => undefined;
    const asked = vi.fn(() => new Promise<Response>((done) => (land = done)));
    vi.stubGlobal('fetch', asked);
    localStorage.clear();
    localStorage.setItem('myclash:departed', 'x');
    await act(async () => window.dispatchEvent(new StorageEvent('storage')));
    // Gone at once, not when the answer comes.
    expect(code()).toBeNull();
    expect(asked).toHaveBeenCalledTimes(1);
    await act(async () => land(signedOut()));
    expect(code()).toBeNull();
  });

  it('opened from a mail leaves its address too', async () => {
    window.history.replaceState({}, '', '/e/fal/pass?t=mailed');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}')),
    );
    await open();
    expect(code()).not.toBeNull();
    await act(async () => forgetSchedules());
    expect(replace).toHaveBeenCalledWith('/e/fal/pass');
    window.history.replaceState({}, '', '/');
  });

  it('is kept when only one Event`s schedule was removed in another tab: nobody left', async () => {
    let land: (answer: Response) => void = () => undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((done) => (land = done))),
    );
    await open();
    window.dispatchEvent(new StorageEvent('storage', { key: 'myclash:schedule:fal' }));
    await act(async () => land(new Response(JSON.stringify({ token: 'hers', expiresAt: null }))));
    expect(code()).not.toBeNull();
    expect(localStorage.getItem(KEY)).toContain('hers');
  });
});
