// @vitest-environment jsdom
/**
 * "Our terms have been updated" asks a person to read and accept. On a hall's screen nobody does, and it
 * pushed the numbers of a final off the bottom (the bout's and the piste's TV).
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LegalUpdateBanner } from './LegalUpdateBanner';

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => at.path }));
vi.mock('@myclash/api-client', () => ({
  fetchMe: async () => ({ ok: true, data: { pendingLegal: ['privacy'] } }),
}));
vi.mock('@myclash/next-i18n/client', () => ({
  useI18n: () => ({ t: (key: string) => key, locale: 'en' }),
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function open(path: string) {
  at.path = path;
  await act(async () => root.render(<LegalUpdateBanner />));
}

it.each(['/e/open/match/m-1/display', '/e/open/lice/Piste%201/display'])(
  'is not on the big screen %s',
  async (path) => {
    await open(path);
    expect(host.innerHTML).toBe('');
  },
);

it.each(['/', '/me', '/e/open', '/e/open/display', '/e/open/match/m-1'])(
  'is on %s',
  async (path) => {
    await open(path);
    expect(host.textContent).toContain('legal.banner.title');
  },
);
