import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oweSignOut, owedSignOut } from '@myclash/api-client';
import { AuthPage } from '../../app/login/AuthPage';
import { I18nProvider } from '../i18n/I18nProvider';
import { OAuthCallback } from './OAuthCallback';

/**
 * Anna left this browser with no network, and her sign-out is owed. Ben signs in: his login takes the place of
 * hers, and the browser may be asking about hers at that very moment. The note goes with his answer, so
 * nothing ends his login. The two other doors (a chosen password, a new one) are tested beside their pages.
 */
const API = 'http://api.test';
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/image', () => ({ default: () => null }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams('code=c0de'),
}));
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('../lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('../lib/oauth-supabase', () => ({
  createOAuthSupabaseClient: () => ({
    auth: {
      exchangeCodeForSession: async () => ({
        data: { session: { access_token: 'a', refresh_token: 'r' } },
        error: null,
      }),
    },
  }),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let status = 200;
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  status = 200;
  oweSignOut(API, { login: 'account', at: 1766700000000 });
  // A hash for `next`: jsdom moves a page only within itself.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ next: '#in' }, { status })),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const draw = (page: React.ReactNode) =>
  act(async () => root.render(<I18nProvider locale="en">{page}</I18nProvider>));

async function signInWithPassword() {
  await draw(<AuthPage initialTab="signin" />);
  const form = container.querySelector('input[type="password"]')!.closest('form')!;
  await act(async () => {
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

describe('a sign-in over a sign-out that is owed', () => {
  it('with a password', async () => {
    await signInWithPassword();
    expect(owedSignOut()).toBeNull();
  });

  it('a password that is refused leaves the sign-out owed: the login that was left still lives', async () => {
    status = 401;
    await signInWithPassword();
    expect(fetch).toHaveBeenCalled();
    expect(owedSignOut()).not.toBeNull();
  });

  it('with Google', async () => {
    await draw(<OAuthCallback mode="admin_login" />);
    await vi.waitFor(() => expect(router.replace).toHaveBeenCalledWith('#in'));
    expect(owedSignOut()).toBeNull();
  });
});
