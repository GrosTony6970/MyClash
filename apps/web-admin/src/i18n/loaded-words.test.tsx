import { act, Component, memo, useEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { I18nContextValue, Translator } from '@myclash/next-i18n/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The words a page has loaded, and the net under the map (ruling 1085). Léa opens the referees in
 * French: she loads `core` and that page's words, in French. A word of a group the map forgot
 * comes a moment later, she keeps what she typed, and one report names the key.
 */
const { loadWords, captureMessage } = vi.hoisted(() => ({
  loadWords: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.unmock('./loaded-words');
vi.mock('./load-words', () => ({ loadWords }));
vi.mock('@sentry/nextjs', () => ({ captureMessage }));
vi.mock('@myclash/i18n/admin-routes', () => ({
  ADMIN_ROUTE_WORDS: {
    '/org/[slug]/referees': 'organizer.refereesPage',
    '/org/[slug]/swiss': 'organizer.swiss organizer.teams',
  },
}));

const REFEREES = '/org/lyon/referees';
const SWISS = '/org/lyon/swiss';
const FILES: Record<string, object> = {
  'fr core': {
    common: { error: 'Un problème.' },
    organizer: { teams: { composition: { column: 'A' } } },
  },
  'fr organizer.refereesPage': { organizer: { refereesPage: { cancel: 'Annuler' } } },
  'fr organizer.swiss': {
    organizer: { swiss: { page: { title: 'Suisse', description: 'Rondes' } } },
  },
  'fr organizer.teams': { organizer: { teams: { title: 'Équipes' } } },
  'en core': { common: { error: 'A problem.' } },
  'en organizer.refereesPage': { organizer: { refereesPage: { cancel: 'Cancel' } } },
};
const asked = () => loadWords.mock.calls.map(([locale, file]) => `${locale} ${file}`);

/** The hook of the tab that is open: a fresh tab has a context of its own. */
let useTab: () => I18nContextValue;

/** A tab: the module holds what was loaded, so each test takes a fresh one. */
async function openTab() {
  vi.resetModules();
  ({ useI18n: useTab } = await import('@myclash/next-i18n/client'));
  const words = await import('./loaded-words');
  const { I18nProvider } = await import('./I18nProvider');
  return { ...words, I18nProvider };
}

let refuse: string | null;
let container: HTMLDivElement;
let root: Root;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  refuse = null;
  loadWords.mockReset().mockImplementation(async (locale: string, file: string) => {
    if (refuse === `${locale} ${file}`) throw new Error(`refused ${file}`);
    return FILES[`${locale} ${file}`];
  });
  captureMessage.mockReset();
  given.length = 0;
  error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  error.mockRestore();
});

describe('the words of a page', () => {
  it('are core and its groups, in its language, each asked once', async () => {
    const tab = await openTab();
    await tab.pageWords('fr', REFEREES);
    // `use()` needs the same promise at each draw of the page.
    expect(tab.pageWords('fr', '/org/dijon/referees')).toBe(tab.pageWords('fr', REFEREES));
    expect(asked()).toEqual(['fr core', 'fr organizer.refereesPage']);

    const { t } = tab.wordsIn('fr');
    expect(t('organizer.refereesPage.cancel')).toBe('Annuler');
    expect(t('common.error')).toBe('Un problème.');
  });

  it('are added on a navigation, and `t` stays the same function', async () => {
    const tab = await openTab();
    await tab.pageWords('fr', REFEREES);
    const before = tab.wordsIn('fr');
    await tab.pageWords('fr', SWISS);

    expect(asked().slice(2)).toEqual(['fr organizer.swiss', 'fr organizer.teams']);
    expect(tab.wordsIn('fr')).toBe(before);
    expect(before.t('organizer.swiss.page.title')).toBe('Suisse');
    // Two files fill one branch: neither takes the words of the other away.
    expect(before.t('organizer.teams.title')).toBe('Équipes');
    expect(before.t('organizer.teams.composition.column')).toBe('A');
    expect(before.t('organizer.refereesPage.cancel')).toBe('Annuler');
  });

  it('of two languages stay apart', async () => {
    const tab = await openTab();
    await Promise.all([tab.pageWords('fr', REFEREES), tab.pageWords('en', REFEREES)]);
    expect(tab.wordsIn('fr').t('organizer.refereesPage.cancel')).toBe('Annuler');
    expect(tab.wordsIn('en').t('organizer.refereesPage.cancel')).toBe('Cancel');
  });

  it('that are refused are asked once, however often the page tries', async () => {
    const tab = await openTab();
    refuse = 'fr organizer.refereesPage';
    for (let i = 0; i < 3; i++) await expect(tab.pageWords('fr', REFEREES)).rejects.toThrow();
    expect(asked()).toEqual(['fr core', 'fr organizer.refereesPage']);
  });

  it('a key no file has reads as before, and is no late word', async () => {
    const tab = await openTab();
    await tab.pageWords('fr', REFEREES);
    const { t } = tab.wordsIn('fr');
    for (const key of ['organizer.refereesPage.nope', 'nowhere.at.all']) {
      expect(t(key)).toBe(`[${key}]`);
    }
    expect(asked()).toHaveLength(2);
    expect(captureMessage).not.toHaveBeenCalled();
  });
});

class Stop extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override render() {
    return this.state.failed ? 'ERROR PAGE' : this.props.children;
  }
}

/** A text kept under `t`, as the compiler keeps it: only a new `t` changes it. */
const Kept = memo(function Kept() {
  const { t } = useTab();
  return (
    <h1>
      {useMemo(
        () => `${t('organizer.swiss.page.title')} ${t('organizer.swiss.page.description')}`,
        [t],
      )}
    </h1>
  );
});
/** Counts her presses, and notes each `t` it was given. */
const given: Translator[] = [];
function Form() {
  const [presses, setPresses] = useState(0);
  const { t } = useTab();
  useEffect(() => void given.push(t), [t]);
  return <button onClick={() => setPresses(presses + 1)}>{presses}</button>;
}

describe('a word of a group this page did not load', () => {
  async function openReferees() {
    const tab = await openTab();
    await tab.pageWords('fr', REFEREES);
    loadWords.mockClear();
    return tab;
  }
  const page = (tab: Awaited<ReturnType<typeof openTab>>) => (
    <Stop>
      <tab.I18nProvider locale="fr">
        <Kept />
        <Form />
      </tab.I18nProvider>
    </Stop>
  );

  it('comes a moment later, and the page keeps what the reader did', async () => {
    const tab = await openReferees();
    let arrive = () => {};
    loadWords.mockImplementation(
      () => new Promise((done) => (arrive = () => done(FILES['fr organizer.swiss']))),
    );
    act(() => root.render(page(tab)));
    expect(container.querySelector('h1')?.textContent).toBe('… …');
    act(() => container.querySelector('button')?.click());
    expect(given).toHaveLength(1);

    await act(async () => arrive());
    expect(container.querySelector('h1')?.textContent).toBe('Suisse Rondes');
    expect(container.querySelector('button')?.textContent).toBe('1');
    // One new `t`, so that a text kept under the old one is made again.
    expect(new Set(given).size).toBe(2);
    expect(asked()).toEqual(['fr organizer.swiss']);
  });

  it('is reported once per key, with its route and never the address', async () => {
    const tab = await openReferees();
    // Not there yet, so each reading of the word finds it missing again.
    loadWords.mockImplementation(() => new Promise(() => undefined));
    act(() => root.render(page(tab)));
    expect(given[0]?.('organizer.swiss.page.title')).toBe('…');
    const said = captureMessage.mock.calls.map(([message]) => message as string);
    expect(said).toHaveLength(2);
    expect(said[0]).toContain('organizer.swiss.page.title, on /org/[slug]/referees');
    expect(said[1]).toContain('organizer.swiss.page.description');
    expect(said.join()).not.toContain('lyon');
    expect(error.mock.calls.flat()).toEqual(expect.arrayContaining(said));
  });

  it('in a click: the first press shows …, the next one the word', async () => {
    const tab = await openReferees();
    const { t } = tab.wordsIn('fr');
    expect(t('organizer.swiss.page.title')).toBe('…');
    await vi.waitFor(() => expect(t('organizer.swiss.page.title')).toBe('Suisse'));
  });

  it('that is refused gives the error page, and is asked once', async () => {
    const tab = await openReferees();
    refuse = 'fr organizer.swiss';
    await act(async () => root.render(page(tab)));
    expect(container.textContent).toBe('ERROR PAGE');
    expect(asked()).toEqual(['fr organizer.swiss']);
  });
});
