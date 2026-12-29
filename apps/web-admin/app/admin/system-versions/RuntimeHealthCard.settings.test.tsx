import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { ToastProvider } from '@myclash/ui';
import { I18nProvider } from '@/i18n/I18nProvider';
import { RuntimeHealthCard } from './RuntimeHealthCard';

/**
 * The form saves every field at once. After a failed read it must not draw the default settings:
 * a Save would replace the stored recipients by nothing.
 */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('./RuntimeHealthTrend', () => ({ RuntimeHealthTrend: () => null }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

const FAILED = {
  ok: false,
  kind: 'http',
  status: 500,
  detail: null,
  code: null,
  details: null,
  validationErrors: null,
};
const STORED = { enabled: true, recipientEmails: ['ops@example.test'], emailLevel: 'critical' };

let host: HTMLDivElement;
let root: Root;
let isDown: boolean;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(async () => {
  isDown = true;
  vi.mocked(apiRequest).mockImplementation((async (_api: string, path: string) =>
    path.endsWith('/alert-settings') && !isDown ? { ok: true, data: STORED } : FAILED) as never);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <I18nProvider locale="en">
        <ToastProvider>
          <RuntimeHealthCard />
        </ToastProvider>
      </I18nProvider>,
    ),
  );
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const press = (label: string) =>
  act(async () => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === label);
    expect(button, label).toBeDefined();
    button!.click();
  });

describe('the alert settings of the runtime health card', () => {
  it('a failed read says so and draws no form; Retry reads again', async () => {
    await press('Alert settings');
    expect(host.querySelector('[role="alert"]')?.textContent).toContain(
      'Could not load the alert settings.',
    );
    expect(host.textContent).not.toContain('Save settings');

    isDown = false;
    await press('Retry');
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe(
      'ops@example.test',
    );
  });
});
