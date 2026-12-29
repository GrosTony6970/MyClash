// @vitest-environment jsdom
import { messages } from '@myclash/i18n/staff';
import type { I18nContextValue } from '@myclash/next-i18n/client';
import { act, createElement, startTransition, useState } from 'react';
import { createRoot, hydrateRoot, type Root } from 'react-dom/client';
import { prerender } from 'react-dom/static';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A page of the pad loads the words of one language. The tablet holds the files of both, so with no
 * network a page has its words, whichever language it was kept in and whichever one is chosen. A
 * referee never reads `[scoring.match.start]`: a page whose words are not there keeps what it shows
 * (the server's HTML, or the language it was in) and asks for the file until it comes.
 */
vi.unmock('./pad-words');

const WORD = 'common.error';
const say = { en: messages.en.common.error, fr: messages.fr.common.error };

/** The files the tablet can reach. One that is not here fails, as with no network. */
let reach: Set<string>;
/** The files whose request is swallowed: no answer, ever. */
let hangs: Set<string>;
let asked: string[];
let host: HTMLDivElement;
let root: Root;

const localeOf = (url: string) => (/\/fr\.[^/]*json$/.test(url) ? 'fr' : 'en');
/** The hook of the page that is open: a fresh page has a context of its own. */
let useI18n: () => I18nContextValue;
function Word() {
  const { locale, t } = useI18n();
  const [hits, setHits] = useState(0);
  return createElement(
    'div',
    null,
    createElement('p', null, `${locale}: ${t(WORD)}`),
    createElement('button', { onClick: () => setHits(hits + 1) }, hits),
  );
}
const hit = () => act(async () => host.querySelector('button')!.click());
const hits = () => host.querySelector('button')!.textContent;

/** A page opened afresh: the module holds what it loaded, so each test takes a new one. */
async function openPage(locale: 'en' | 'fr') {
  vi.resetModules();
  ({ useI18n } = await import('@myclash/next-i18n/client'));
  const { I18nProvider } = await import('./I18nProvider');
  // In a transition, as the router draws a page, and draws it again (`LanguageSwitcher`).
  const draw = (page: 'en' | 'fr') =>
    act(async () =>
      startTransition(() =>
        root.render(createElement(I18nProvider, { locale: page, children: createElement(Word) })),
      ),
    );
  await draw(locale);
  return draw;
}
const shown = () => host.querySelector('p')?.textContent ?? null;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  reach = new Set(['en', 'fr']);
  hangs = new Set();
  asked = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const locale = localeOf(url);
    asked.push(locale);
    if (hangs.has(locale)) {
      return new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      });
    }
    if (!reach.has(locale)) return new Response('Asset unavailable offline', { status: 503 });
    return Response.json(messages[locale]);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.head.replaceChildren();
  document.cookie = 'mc_locale=; path=/; max-age=0';
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the words of a page', () => {
  it.each(['en', 'fr'] as const)('in %s are one file, its own', async (locale) => {
    await openPage(locale);
    expect(shown()).toBe(`${locale}: ${say[locale]}`);
    expect(asked).toEqual([locale]);
  });

  it('names both files in the page: the worker keeps every file a page names', async () => {
    await openPage('fr');
    const named = [...document.head.querySelectorAll('meta[name="pad-words"]')];
    expect(named.map((meta) => localeOf(meta.getAttribute('content')!)).sort()).toEqual([
      'en',
      'fr',
    ]);
  });

  // Drawn with English words, the server's French HTML would not match them (React error 418).
  it('are never the other language’s: a page in French waits for the French file', async () => {
    reach.delete('fr');
    await openPage('fr');
    expect(shown()).toBeNull();
    reach.add('fr');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(shown()).toBe(`fr: ${say.fr}`);
    expect(asked).toEqual(['fr', 'fr']);
  });

  it('are asked again when a request is swallowed, and leave no timer', async () => {
    hangs.add('fr');
    await openPage('fr');
    hangs.clear();
    await act(() => vi.advanceTimersByTimeAsync(17_000));
    expect(shown()).toBe(`fr: ${say.fr}`);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('that cannot be read at all draw nothing, never a key, and come when they can', async () => {
    reach.clear();
    await openPage('fr');
    expect(shown()).toBeNull();
    reach.add('fr');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(shown()).toBe(`fr: ${say.fr}`);
  });
});

describe('a change of language', () => {
  it('online: the server draws the page in the new language, and its file is loaded', async () => {
    const draw = await openPage('en');
    document.cookie = 'mc_locale=fr; path=/';
    await draw('fr');
    expect(shown()).toBe(`fr: ${say.fr}`);
    expect(document.documentElement.lang).toBe('fr');
  });

  // The kept page is in the language of the day it was kept.
  it('with no network: a page kept in English opens in the French the tablet chose', async () => {
    document.cookie = 'mc_locale=fr; path=/';
    await openPage('en');
    expect(shown()).toBe(`fr: ${say.fr}`);
    expect(document.documentElement.lang).toBe('fr');
  });

  it('back to the language of the kept page', async () => {
    document.cookie = 'mc_locale=fr; path=/';
    const draw = await openPage('en');
    document.cookie = 'mc_locale=en; path=/';
    await draw('en');
    expect(shown()).toBe(`en: ${say.en}`);
  });

  it('whose file is refused leaves the page alive in its own words, and comes with the file', async () => {
    const draw = await openPage('en');
    reach.clear();
    await draw('fr');
    expect(shown()).toBe(`en: ${say.en}`);
    await hit();
    expect(hits()).toBe('1');

    reach.add('fr');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(shown()).toBe(`fr: ${say.fr}`);
    expect(hits()).toBe('1');
  });

  it('with no network, not kept: a kept page stays in its language, and says so', async () => {
    document.cookie = 'mc_locale=fr; path=/';
    reach.delete('fr');
    await openPage('en');
    expect(shown()).toBe(`en: ${say.en}`);
    expect(document.documentElement.lang).toBe('en');
    await hit();
    expect(hits()).toBe('1');
    reach.add('fr');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    expect(shown()).toBe(`fr: ${say.fr}`);
    expect(document.documentElement.lang).toBe('fr');
  });
});

/** The server's HTML of a page, put on the screen as the browser has it before a script has run. */
async function serverHtml(locale: 'en' | 'fr') {
  vi.resetModules();
  ({ useI18n } = await import('@myclash/next-i18n/client'));
  const { I18nProvider } = await import('./I18nProvider');
  const page = () => createElement(I18nProvider, { locale, children: createElement(Word) });
  const { prelude } = await prerender(page());
  // React puts these in the head of a whole page.
  host.innerHTML = (await new Response(prelude).text()).replace(/<(?:meta|link)[^>]*>/g, '');
  return page;
}

describe('the first load', () => {
  it('keeps the server’s HTML until the words of its language are there, then comes alive', async () => {
    await serverHtml('fr');
    expect(shown()).toBe(`fr: ${say.fr}`);
    const drawn = host.querySelector('p');

    // The browser: a fresh page, whose French file is refused and whose English one is not.
    vi.resetModules();
    ({ useI18n } = await import('@myclash/next-i18n/client'));
    const { I18nProvider } = await import('./I18nProvider');
    reach.delete('fr');
    const onRecoverableError = vi.fn();
    await act(async () => {
      root = hydrateRoot(
        host,
        createElement(I18nProvider, { locale: 'fr', children: createElement(Word) }),
        { onRecoverableError },
      );
    });
    await act(() => vi.advanceTimersByTimeAsync(4_000));
    expect(shown()).toBe(`fr: ${say.fr}`);
    await hit();
    expect(hits()).toBe('0');

    reach.add('fr');
    await act(() => vi.advanceTimersByTimeAsync(2_000));
    await hit();
    expect(hits()).toBe('1');
    // The same HTML, taken over: not drawn a second time.
    expect(host.querySelector('p')).toBe(drawn);
    expect(onRecoverableError).not.toHaveBeenCalled();
  });
});

/**
 * The first install of the worker takes what it got, so a wifi that drops in the middle can leave a
 * tablet with one language. A page that is up asks for both files once, through the worker.
 */
describe('the files a first install missed', () => {
  function workers(controller: object | null) {
    const target = Object.assign(new EventTarget(), { controller });
    vi.stubGlobal('navigator', Object.create(navigator, { serviceWorker: { value: target } }));
    return target;
  }

  it('are asked through the worker in charge, once, after the page is up', async () => {
    workers({});
    const draw = await openPage('en');
    expect(shown()).toBe(`en: ${say.en}`);
    expect(asked).toEqual(['en', 'en', 'fr']);
    await draw('en');
    expect(asked).toHaveLength(3);
  });

  it('wait for the worker when none is in charge yet', async () => {
    const target = workers(null);
    await openPage('en');
    expect(asked).toEqual(['en']);
    await act(async () => target.dispatchEvent(new Event('controllerchange')));
    expect(asked).toEqual(['en', 'en', 'fr']);
  });
});
