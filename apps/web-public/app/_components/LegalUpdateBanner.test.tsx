// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEGAL_POLICIES } from '@myclash/types';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { LegalSection } from '../me/settings/LegalSection';
import { LegalUpdateBanner } from './LegalUpdateBanner';

/**
 * Ruled 2026-12-25: read, then accept. The first press opens the changed text, a second button
 * records the consent, and each changed document is shown. The network alone is a double here.
 */
let path = '/events';
vi.mock('next/navigation', () => ({ usePathname: () => path }));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let pending: string[];
let answer: () => Response;
let posts: unknown[];
let asked: Array<{ path: string; signal: AbortSignal | null | undefined }>;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  path = '/events';
  pending = ['terms', 'privacy'];
  posts = [];
  asked = [];
  answer = () => {
    pending = [];
    return json({ pending });
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const at = new URL(url).pathname;
      asked.push({ path: at, signal: init.signal });
      if (at === '/api/v1/me') return json({ type: 'claimed', pendingLegal: pending });
      if (init.method === 'POST') {
        posts.push(JSON.parse(String(init.body)));
        return answer();
      }
      return json({ accepted: [], pending });
    }),
  );
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const show = (withSettings = false) =>
  act(async () =>
    root.render(
      <I18nProvider locale="en">
        <LegalUpdateBanner />
        {withSettings && <LegalSection apiUrl="http://api.test" />}
      </I18nProvider>,
    ),
  );
const banner = () => host.querySelector('[role="status"]');
const link = (label: string) =>
  [...banner()!.querySelectorAll('a')].find((a) => a.textContent === label);
const button = (label: string) =>
  [...host.querySelectorAll('button')].find((b) => b.textContent === label);
const press = (node: HTMLElement | undefined) =>
  act(async () => {
    expect(node).toBeDefined();
    node!.click();
  });

const TERMS = 'Read the Terms of Service';
const PRIVACY = 'Read the Privacy Policy';
const ACCEPT = 'I have read and accept';

describe('the banner of a changed policy', () => {
  it('records nothing before both changed texts were opened', async () => {
    await show();
    expect(link(TERMS)!.getAttribute('href')).toContain(LEGAL_POLICIES.terms.path.en);
    expect(link(PRIVACY)!.getAttribute('href')).toContain(LEGAL_POLICIES.privacy.path.en);
    expect(button(ACCEPT)).toBeUndefined();

    await press(link(TERMS));
    await press(link(TERMS));
    expect(button(ACCEPT)).toBeUndefined();
    await press(link(PRIVACY));
    expect(posts).toEqual([]);

    await press(button(ACCEPT));
    expect(posts).toEqual([
      {
        acceptedTerms: LEGAL_POLICIES.terms.version,
        acceptedPrivacy: LEGAL_POLICIES.privacy.version,
      },
    ]);
    expect(banner()).toBeNull();
  });

  it('shows only the document that changed', async () => {
    pending = ['privacy'];
    await show();
    expect(link(TERMS)).toBeUndefined();
    await press(link(PRIVACY));
    expect(button(ACCEPT)).toBeDefined();
  });

  it.each([
    [400, 'legal_version_stale', 'Reload the page and accept the current version'],
    [500, 'internal_error', 'Your acceptance was not saved. Try again.'],
  ])('a %i keeps the page, and says why nothing was recorded', async (status, code, words) => {
    pending = ['terms'];
    answer = () => json({ status, code, detail: 'x' }, status);
    await show();
    await press(link(TERMS));
    await press(button(ACCEPT));
    expect(banner()!.textContent).toContain(words);
  });

  it('goes away when the person accepts in Settings', async () => {
    await show(true);
    await press(button('Accept the current version'));
    expect(posts).toHaveLength(1);
    expect(banner()).toBeNull();
  });

  it('Settings hears an acceptance made in the banner', async () => {
    await show(true);
    await press(link(TERMS));
    await press(link(PRIVACY));
    await press(button(ACCEPT));
    expect(button('Accept the current version')).toBeUndefined();
  });

  it('a read still on its way does not bring the banner back after an acceptance', async () => {
    let late: (r: Response) => void = () => {};
    const net = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(((url: string, init?: RequestInit) =>
      new URL(url).pathname === '/api/v1/me'
        ? new Promise<Response>((resolve) => (late = resolve))
        : net(url, init)) as typeof fetch);
    await show(true);
    await press(button('Accept the current version'));
    await act(async () => late(json({ type: 'claimed', pendingLegal: ['terms'] })));
    expect(banner()).toBeNull();
  });

  it('a text opened with the middle button counts, a right click does not', async () => {
    pending = ['terms'];
    await show();
    const aux = (which: number) =>
      act(async () => {
        link(TERMS)!.dispatchEvent(new MouseEvent('auxclick', { bubbles: true, button: which }));
      });
    await aux(2);
    expect(button(ACCEPT)).toBeUndefined();
    await aux(1);
    expect(button(ACCEPT)).toBeDefined();
  });

  it('is not on a hall screen, and asks nothing there', async () => {
    path = '/e/open/lice/1/display';
    await show();
    expect(banner()).toBeNull();
    expect(asked).toEqual([]);
  });

  it('ends its read of the login with the page', async () => {
    await show();
    const read = asked.find((a) => a.path === '/api/v1/me');
    expect(read!.signal!.aborted).toBe(false);
    act(() => root.render(null));
    expect(read!.signal!.aborted).toBe(true);
  });
});
