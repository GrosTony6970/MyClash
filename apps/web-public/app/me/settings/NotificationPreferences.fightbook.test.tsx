// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../../src/i18n/I18nProvider';
import { NotificationPreferences } from './NotificationPreferences';

/** The FightBook notices share one switch; the recap has its own (ruling 1914, ARCHITECTURE §11ter.2). */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PREFS = {
  matchStartingMinutesBefore: 10,
  workshopStartingMinutesBefore: 15,
  refereeStartingMinutesBefore: 10,
  scheduleChanges: true,
  resultsPublished: true,
  organizerUpdates: true,
  swissRoundPublished: true,
  fightbook: true,
  recapReady: true,
  enabled: true,
};

let container: HTMLDivElement;
let root: Root;
const calls: Array<{ method: string; body: unknown }> = [];
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  calls.length = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method: init?.method ?? 'GET', body });
      return new Response(JSON.stringify({ ...PREFS, ...(body ?? {}) }), { status: 200 });
    }),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('a notice switch', () => {
  it.each([
    ['en', 'FightBook', { fightbook: false }],
    ['en', 'Your recap', { recapReady: false }],
    ['fr', 'Votre récap', { recapReady: false }],
  ] as const)('is on the settings page (%s, "%s") and saves %o', async (locale, label, saved) => {
    await act(async () =>
      root.render(
        <I18nProvider locale={locale}>
          <NotificationPreferences apiUrl="http://api.test" />
        </I18nProvider>,
      ),
    );
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    const toggle = container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
    expect(toggle?.getAttribute('aria-checked')).toBe('true');
    await act(async () => toggle!.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual(saved);
    expect(toggle?.getAttribute('aria-checked')).toBe('false');
  });
});
