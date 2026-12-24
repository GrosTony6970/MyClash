// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import NotificationSettingsClient from './NotificationSettingsClient';

vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(async () => ({ ok: true, data: [] })),
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
});

it('a browser that never gives a worker reads "not supported" after 10 seconds, never a spinner', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Notification', { permission: 'default' });
  vi.stubGlobal('PushManager', class {});
  Object.defineProperty(navigator, 'serviceWorker', {
    configurable: true,
    value: { ready: new Promise(() => undefined) },
  });
  const container = document.createElement('div');
  const root = createRoot(container);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <NotificationSettingsClient />
      </I18nProvider>,
    ),
  );
  await act(async () => vi.advanceTimersByTimeAsync(9_999));
  expect(container.textContent).not.toContain('not supported by this browser');
  await act(async () => vi.advanceTimersByTimeAsync(2));
  expect(container.textContent).toContain('not supported by this browser');
  act(() => root.unmount());
});
