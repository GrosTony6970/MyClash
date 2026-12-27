import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@/i18n/I18nProvider';
import { LegalUpdateBanner } from './LegalUpdateBanner';

/** The banner itself is tested in web-public; here, only where this app draws it. */
let path = '/admin';
vi.mock('next/navigation', () => ({ usePathname: () => path }));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify({ type: 'claimed', pendingLegal: ['terms'] }), {
          headers: { 'content-type': 'application/json' },
        }),
    ),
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

describe('where the banner of a changed policy is drawn', () => {
  it.each([
    ['/admin', true],
    ['/org/lyon/events/e1/live', true],
    ['/display/m1', false],
    ['/display/wall/e1', false],
  ])('%s: %s', async (at, isDrawn) => {
    path = at;
    await act(async () =>
      root.render(
        <I18nProvider locale="en">
          <LegalUpdateBanner />
        </I18nProvider>,
      ),
    );
    expect(host.querySelector('[role="status"]') !== null).toBe(isDrawn);
  });
});
