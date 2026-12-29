import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ApiClient from '@myclash/api-client';
import { apiRequest } from '@myclash/api-client';
import { I18nProvider } from '@/i18n/I18nProvider';
import { AuditLogPanel } from './AuditLogPanel';
import { PlatformLogPanel } from './PlatformLogPanel';

/** Both logs print their times on the reader's clock, so the two day boxes are sent with it. */
vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.mocked(apiRequest).mockReset();
  vi.mocked(apiRequest).mockResolvedValue({
    ok: true,
    data: { items: [], total: 0, page: 1, perPage: 50, totalPages: 1, truncated: false },
  } as never);
  const real = Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
    ...real,
    timeZone: 'America/New_York',
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

async function pick(input: HTMLInputElement, day: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, day);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function press(name: string) {
  const button = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === name);
  if (!button) throw new Error(`no ${name} button`);
  await act(async () => button.click());
}

const lastQuery = () =>
  new URLSearchParams(String(vi.mocked(apiRequest).mock.lastCall?.[1]).split('?')[1]);

describe.each([
  ['Audit', AuditLogPanel],
  ['Platform', PlatformLogPanel],
])('the day boxes of the %s tab', (_name, Panel) => {
  beforeEach(async () => {
    await act(async () => {
      root.render(
        <I18nProvider locale="en">
          <Panel />
        </I18nProvider>,
      );
    });
  });

  it("sends the two days with the reader's zone", async () => {
    const [from, to] = host.querySelectorAll<HTMLInputElement>('input[type="date"]');
    await pick(from!, '2026-12-25');
    await pick(to!, '2026-12-25');
    await press('Apply filters');

    expect(lastQuery().get('from')).toBe('2026-12-25');
    expect(lastQuery().get('to')).toBe('2026-12-25');
    expect(lastQuery().get('timezone')).toBe('America/New_York');
    // The Audit tab's file has the rows of the list.
    const file = host.querySelector<HTMLAnchorElement>('a[href*="export.csv"]');
    if (file) expect(file.href).toContain('to=2026-12-25&timezone=America%2FNew_York');
  });

  it('sends no zone when no day is chosen', () => {
    expect(lastQuery().has('timezone')).toBe(false);
  });
});
