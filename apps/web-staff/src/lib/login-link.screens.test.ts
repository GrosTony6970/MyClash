// @vitest-environment jsdom
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { MagicLinkForm } from '../../app/login/MagicLinkForm';
import { I18nProvider } from '../i18n/I18nProvider';

/**
 * Marc, an organiser, asks for a login link on the staff app. A `login` link opens the organisers' app; it was
 * asked for with the staff app's own address of the pistes, which the organisers' app has not: "page not found".
 * The pistes open with a PIN alone, so the link leads to his workspace (operator, 2026-12-25), and the form says so.
 */
vi.mock('next/image', () => ({ default: () => null }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => vi.unstubAllGlobals());

it('the link asked for here opens a page of the organisers` app, and the form says so', async () => {
  const fetched = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
  vi.stubGlobal('fetch', fetched);
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      createElement(I18nProvider, { locale: 'en', children: createElement(MagicLinkForm) }),
    ),
  );
  expect(container.textContent).toContain('The link opens the organisers’ app.');
  await act(async () => {
    const submit = new Event('submit', { bubbles: true, cancelable: true });
    container.querySelector('form')!.dispatchEvent(submit);
  });

  const [url, init] = fetched.mock.calls[0]!;
  expect(url).toBe('/api/v1/auth/magic-link');
  const asked = JSON.parse(init.body as string) as { type: string; redirectTo: string };
  expect(asked).toEqual({ email: '', type: 'login', redirectTo: '/dashboard' });
  const page = join(__dirname, '../../../web-admin/app/dashboard/page.tsx');
  expect(existsSync(page), 'where the link leads').toBe(true);
  act(() => root.unmount());
});
