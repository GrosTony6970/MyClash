// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oweSignOut, owedSignOut, settleSignOut } from '@myclash/api-client';
import type * as I18nClient from '@myclash/next-i18n/client';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { thisPhoneIsOf } from '../../src/components/me/schedule-copy';
import { SiteHeader } from './SiteHeader';

/**
 * Anna signed out with no network, and her login is still in the browser. The sign-in page waits for nobody,
 * so its header would name her to Ben, and note the phone as hers again.
 */
vi.mock('next/navigation', () => ({
  usePathname: () => '/login',
}));
// It asks the app's router, which a test has none of.
vi.mock('@myclash/next-i18n/client', async (importOriginal) => ({
  ...(await importOriginal<typeof I18nClient>()),
  LanguageSwitcher: () => null,
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ANNA = {
  type: 'claimed',
  user: { id: 'a1', email: 'anna@example.test', display_name: 'Anna' },
};
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  settleSignOut();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(ANNA)),
  );
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const draw = () =>
  act(async () =>
    root.render(
      <I18nProvider locale="en">
        <SiteHeader />
      </I18nProvider>,
    ),
  );

describe('the header', () => {
  it('names who is signed in', async () => {
    await draw();
    expect(container.textContent).toContain('Anna');
    expect(localStorage.getItem('myclash:whose')).toBe('a1');
  });

  it('does not name who signed out with no network', async () => {
    oweSignOut('http://localhost:4000', { login: 'account', at: Date.now() });
    await draw();
    expect(fetch).toHaveBeenCalled();
    expect(container.textContent).not.toContain('Anna');
    expect(localStorage.getItem('myclash:whose')).toBeNull();
  });

  // She left in the organisers' app, where this phone's things are not known: they are still Ben's.
  it('nor does any page that reads her take the sign-out for done', () => {
    localStorage.setItem('myclash:whose', 'b1');
    oweSignOut('http://localhost:4000', { login: 'account', at: Date.now() });
    thisPhoneIsOf('a1');
    expect(owedSignOut()).not.toBeNull();
  });
});
