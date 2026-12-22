// @vitest-environment jsdom
import { StrictMode, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { en } from '@myclash/i18n';
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import PublicOAuthCallbackPage from './page';

/**
 * React runs an effect twice in development. The Google code is exchanged once, by the first run,
 * and the second run is the one that draws the answer: it must name the step that failed, which
 * only the first run went through.
 */

const wire = vi.hoisted(() => {
  const replace = vi.fn();
  return {
    replace,
    // One router and one address for the page's life, as Next gives.
    router: { replace },
    address: { current: new URLSearchParams() },
    exchangeCodeForSession: vi.fn(),
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => wire.router,
  useSearchParams: () => wire.address.current,
}));
vi.mock('../../../../src/lib/oauth-supabase', () => ({
  createOAuthSupabaseClient: () => ({
    auth: { exchangeCodeForSession: wire.exchangeCodeForSession },
  }),
}));

const errors = en.auth.oauth.errors;

let container: HTMLDivElement;
let root: Root;
let server: ReturnType<typeof vi.fn>;

/** Opens the page as development does. Each test has its own code: a code is spent for good. */
async function open(code: string) {
  wire.address.current = new URLSearchParams({ code, mode: 'public_login' });
  await act(async () => {
    root.render(
      <StrictMode>
        <I18nProvider locale="en">
          <PublicOAuthCallbackPage />
        </I18nProvider>
      </StrictMode>,
    );
  });
}

const sentence = () => container.querySelector('[role="alert"]')?.textContent;
const details = () => container.querySelector('pre')?.textContent;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  wire.replace.mockReset();
  wire.exchangeCodeForSession.mockReset().mockResolvedValue({
    data: { session: { access_token: 'access', refresh_token: 'refresh' } },
    error: null,
  });
  server = vi.fn();
  vi.stubGlobal('fetch', server);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Google sign-in page, its effect run twice', () => {
  it('the server cannot be reached: it says so, not that Google failed', async () => {
    server.mockRejectedValue(new TypeError('Failed to fetch'));

    await open('code-unreachable');

    expect(sentence()).toBe(errors.network);
    expect(details()).toContain('posting: TypeError');
    expect(server).toHaveBeenCalledTimes(1);
  });

  it('the server refuses: the details name the step', async () => {
    server.mockResolvedValue(new Response('{}', { status: 403 }));

    await open('code-refused');

    expect(sentence()).toBe(errors.serverRejected.replace('{status}', '403'));
    expect(details()).toContain('posting: ServerRejectedError');
  });

  // The answer's first line can arrive and its body not: the read fails, not the answer.
  it.each([
    ['times out', new DOMException('too slow', 'TimeoutError'), errors.timeout],
    ['is cut', new TypeError('terminated'), errors.network],
    ['is no JSON', new SyntaxError('Unexpected token <'), errors.parseFailed],
  ])('the answer %s while it is read: that sentence', async (how, failure, expected) => {
    server.mockResolvedValue({ ok: true, json: () => Promise.reject(failure) });

    await open(`code-answer-${how}`);

    expect(sentence()).toBe(expected);
    expect(details()).toContain('posting: ');
  });

  it('Google refuses the code: that sentence, and the server is not asked', async () => {
    wire.exchangeCodeForSession.mockResolvedValue({
      data: { session: null },
      error: new Error('code spent'),
    });

    await open('code-spent');

    expect(sentence()).toBe(errors.exchangeFailed);
    expect(details()).toContain('exchanging: Error');
    expect(server).not.toHaveBeenCalled();
  });

  it('no code in the address: that sentence', async () => {
    await open('');

    expect(sentence()).toBe(errors.missingCode);
    expect(details()).toContain('validating: ValidationError');
  });

  it('a sign-in that works opens the page the server names, once, and shows no error', async () => {
    server.mockResolvedValue(new Response(JSON.stringify({ next: '/me/fighter' })));

    await open('code-good');

    expect(wire.replace.mock.calls).toEqual([['/me/fighter']]);
    expect(wire.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    expect(sentence()).toBeUndefined();
  });
});
