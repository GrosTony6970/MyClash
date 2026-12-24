// @vitest-environment jsdom
import { act } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../../src/i18n/I18nProvider';
import { NoNetwork } from './NoNetwork';

/**
 * The page in place of one that did not come (rulings 1760, 1761). The worker kept its HTML earlier, and
 * shows it under any address: so it is drawn on the server first, then taken over by the browser.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ID = '3f0c2f64-1d2a-4c56-9a43-0a4f7f3f1b11';
const pass = (slug: string, expiresAt: string | null = null) =>
  localStorage.setItem(`mc_event_pass:${slug}`, JSON.stringify({ token: 't', expiresAt }));
const schedule = (key: string) =>
  localStorage.setItem(`myclash:schedule:${key}`, JSON.stringify({ schedule: {}, fetchedAt: 1 }));

let container: HTMLDivElement;
let root: Root | undefined;
let faults: unknown[];
beforeEach(() => {
  faults = [];
  container = document.createElement('div');
  document.body.append(container);
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, '', '/');
});

async function shownAt(path: string, locale: 'en' | 'fr' = 'en') {
  const page = (
    <I18nProvider locale={locale}>
      <NoNetwork />
    </I18nProvider>
  );
  // Drawn for its own address, before anybody asked for another one.
  window.history.replaceState({}, '', '/offline');
  container.innerHTML = renderToString(page);
  window.history.replaceState({}, '', path);
  await act(async () => {
    root = hydrateRoot(container, page, { onRecoverableError: (error) => faults.push(error) });
  });
  // The browser takes the page over as it is: another first draw would be a fault.
  expect(faults).toEqual([]);
  return {
    text: container.textContent ?? '',
    links: [...container.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')]),
  };
}

describe('the "No network" page', () => {
  it.each(['/e/fal/live', '/e/fal/match/m-1', '/e/fal/lice/Piste%201'])(
    'says on %s that the live scores need the network, and offers that Event`s two pages',
    async (path) => {
      const { text, links } = await shownAt(path);
      expect(text).toContain('The live scores need the network.');
      expect(links).toEqual([
        ['My pass', '/e/fal/pass'],
        ['My schedule', '/e/fal/my-schedule'],
      ]);
    },
  );

  it('offers the schedule on the side of the app it was asked from', async () => {
    const { text, links } = await shownAt('/me/events/fal/workshops');
    expect(text).toContain('This page needs the network.');
    expect(links).toContainEqual(['My schedule', '/me/events/fal/schedule']);
  });

  it('but the guest`s page when this phone holds the guest`s copy', async () => {
    schedule('fal');
    const { links } = await shownAt('/me/events/fal');
    expect(links).toEqual([
      ['My pass', '/e/fal/pass'],
      ['My schedule', '/e/fal/my-schedule'],
    ]);
  });

  it('lists what this phone holds, each Event once, and only what it holds of it', async () => {
    pass('fal');
    schedule('fal');
    pass('lyon');
    schedule('dijon');
    const { text, links } = await shownAt('/');
    expect(text).toContain('On this phone');
    expect(links).toEqual([
      ['My schedule', '/e/dijon/my-schedule'],
      ['My pass', '/e/fal/pass'],
      ['My schedule', '/e/fal/my-schedule'],
      ['My pass', '/e/lyon/pass'],
    ]);
  });

  it('does not list the Event that was asked twice', async () => {
    pass('fal');
    expect((await shownAt('/e/fal/people')).links).toHaveLength(2);
  });

  it('lists no expired pass, no broken entry, and never an id', async () => {
    pass('old', '2020-01-01T00:00:00Z');
    localStorage.setItem('mc_event_pass:broken', '{');
    localStorage.setItem('myclash:schedule:broken', 'null');
    localStorage.setItem('something-else', '1');
    schedule(ID);
    const { text, links } = await shownAt('/fighters');
    expect(links).toEqual([]);
    expect(text).not.toContain('On this phone');
    expect(text).not.toContain(ID);
  });

  it('still shows when the browser refuses its storage', async () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('refused', 'SecurityError');
    });
    expect((await shownAt('/')).text).toContain('No network');
  });

  it('names the Event of each link, for a list of links read aloud', async () => {
    pass('fal');
    pass('lyon');
    await shownAt('/');
    expect([...container.querySelectorAll('a')].map((a) => a.getAttribute('aria-label'))).toEqual([
      'My pass, fal',
      'My pass, lyon',
    ]);
  });

  it('is in French for a French reader, with a Retry', async () => {
    const { text } = await shownAt('/e/fal/live', 'fr');
    expect(text).toContain('Pas de réseau');
    expect(text).toContain('Les scores en direct ont besoin du réseau.');
    expect(container.querySelector('button')?.textContent).toBe('Réessayer');
  });
});
