// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import type { HeadToHead } from '@myclash/types/head-to-head';
import { I18nProvider } from '../../../../src/i18n/I18nProvider';
import type { HistoryMatch } from './HistoryLine';
import { MatchHistoryModal } from './MatchHistoryModal';

/** A fighter's history, and in the same window her meetings with one opponent (slice 2). */
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const match = (id: string, over: Partial<HistoryMatch> = {}): HistoryMatch => ({
  id,
  matchScheduledAt: null,
  eventId: 'e',
  eventName: 'FAL',
  eventSlug: 'fal',
  eventDate: '2025-03-14',
  tournamentId: 't',
  tournamentName: 'Longsword Open',
  weapon: 'longsword',
  opponentName: 'Dupont',
  opponentSlug: 'dupont',
  ourScore: 7,
  opponentScore: 5,
  outcome: 'win',
  status: 'completed',
  ...over,
});
const met = (nameB: string): HeadToHead => ({
  shown: true,
  nameA: 'Martin',
  nameB,
  count: { meetings: 1, winsA: 1, winsB: 0, draws: 0, doubleLosses: 0 },
  lines: [
    {
      matchId: 'm-1',
      eventSlug: 'fal',
      eventName: 'FAL',
      eventDate: '2025-03-14',
      tournamentName: 'Longsword Open',
      weapon: null,
      fought: true,
      club: false,
      scoreA: 7,
      scoreB: 5,
      result: 'a',
    },
  ],
});

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.mocked(apiRequest).mockReset();
});

const failed = { ok: false, kind: 'network' };
const versusReads = () =>
  vi.mocked(apiRequest).mock.calls.flatMap(([, path]) => (path.includes('/versus/') ? [path] : []));
const pageReads = () =>
  vi
    .mocked(apiRequest)
    .mock.calls.flatMap(([, path]) =>
      path.includes('/matches?')
        ? [Number(new URLSearchParams(path.split('?')[1]).get('offset'))]
        : [],
    );

/** The window over these pages of history; `versus` answers the meetings, `page` replaces a page. */
async function open(
  pages: HistoryMatch[][],
  {
    locale = 'en' as 'en' | 'fr',
    versus = (_path: string): unknown => failed,
    page = (offset: number): unknown => ({
      ok: true,
      data: { items: pages[offset / 20] ?? [], total: pages.flat().length },
    }),
  } = {},
) {
  vi.mocked(apiRequest).mockImplementation((async (_api: string, path: string) =>
    path.includes('/versus/')
      ? versus(path)
      : page(Number(new URLSearchParams(path.split('?')[1]).get('offset')))) as never);
  await act(async () =>
    root.render(
      <I18nProvider locale={locale}>
        <MatchHistoryModal slug="martin" apiUrl="https://api.test" onClose={() => undefined} />
      </I18nProvider>,
    ),
  );
}
const rows = () => [...document.querySelectorAll('[data-testid="history-line"]')];
const button = (name: string) =>
  [...document.querySelectorAll('button')].find(
    (one) => (one.getAttribute('aria-label') ?? one.textContent) === name,
  );
const press = (name: string) =>
  act(async () => {
    const found = button(name);
    if (!found) throw new Error(`no button ${name}`);
    found.focus();
    found.click();
  });
const listShown = () => rows()[0]?.closest('[hidden]') === null;

describe('a line of the history', () => {
  it('has its link and its button side by side, never one in the other', async () => {
    await open([[match('m-1')]]);
    const [row] = rows();
    expect(row?.querySelector('a')?.getAttribute('href')).toBe(
      '/e/fal/match/m-1?return=%2Ffighters%2Fmartin',
    );
    expect(row?.querySelector('button')?.textContent).toBe('Meetings');
    expect(row?.querySelector('a button, button a')).toBeNull();
  });

  it.each([null, undefined])('has no button for an opponent with page %s', async (opponentSlug) => {
    await open([[match('m-1', { opponentSlug })]]);
    expect(rows()[0]?.textContent).toContain('Dupont');
    expect(rows()[0]?.querySelector('button')).toBeNull();
  });

  it('says the result in the reader’s language, and none for a bout in play', async () => {
    const letters = () => rows().map((row) => row.querySelector('.rounded-full')?.textContent);
    await open(
      [
        [
          match('w'),
          match('d', { outcome: 'draw' }),
          match('l', { outcome: 'loss' }),
          match('r', { outcome: null, status: 'running' }),
        ],
      ],
      { locale: 'fr' },
    );
    expect(letters()).toEqual(['V', 'N', 'D', undefined]);
  });
});

describe('a page that could not be read', () => {
  it('says so, never "No matches yet."', async () => {
    await open([], { page: () => failed });
    expect(document.body.textContent).toContain('Could not load the match history.');
    expect(document.body.textContent).not.toContain('No matches yet.');
  });

  it('a history with no bout still says it has none', async () => {
    await open([[]]);
    expect(document.body.textContent).toContain('No matches yet.');
  });

  it('after "Load more", keeps the lines and asks for the same page again', async () => {
    const full = Array.from({ length: 20 }, (_, i) => match(`m-${i}`));
    let down: unknown = failed;
    await open([], {
      page: (offset) => {
        if (offset > 0 && down) return down;
        return { ok: true, data: { items: offset ? [match('late')] : full, total: 21 } };
      },
    });
    await press('Load more');
    expect(rows()).toHaveLength(20);
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'Could not load the match history.',
    );
    // The next try takes the words away first: a second failure is heard again.
    let land: (answer: unknown) => void = () => undefined;
    down = new Promise((done) => (land = done));
    await press('Load more');
    expect(document.querySelector('[role="alert"]')).toBeNull();
    await act(async () => land(failed));
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    down = null;
    await press('Load more');
    expect(rows()).toHaveLength(21);
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(pageReads()).toEqual([0, 20, 20, 20]);
  });
});

describe('Meetings', () => {
  it('opens the block in the window, then gives back the list and the button', async () => {
    await open(
      [
        Array.from({ length: 20 }, (_, i) => match(`m-${i}`)),
        [match('late', { opponentName: 'Durand', opponentSlug: 'durand' })],
      ],
      { versus: () => ({ ok: true, data: met('Durand') }) },
    );
    await press('Load more');
    await press('Meetings with Durand');

    expect(versusReads()).toEqual(['/api/v1/fighters/martin/versus/durand']);
    // Heard by a screen reader: the focus is on the way back when the answer lands.
    expect(document.querySelector('[role="status"]')?.textContent).toBe('They have met once');
    expect(document.body.textContent).toContain('They have met once');
    expect(
      document.querySelector('[data-testid="head-to-head-line"] a')?.getAttribute('href'),
    ).toBe('/e/fal/match/m-1?return=%2Ffighters%2Fmartin');
    expect(listShown()).toBe(false);
    expect(document.activeElement).toBe(button('← Back to the match history'));

    await press('← Back to the match history');
    expect(document.body.textContent).not.toContain('They have met once');
    expect(listShown()).toBe(true);
    expect(rows()).toHaveLength(21);
    expect(pageReads()).toEqual([0, 20]);
    expect(document.activeElement).toBe(button('Meetings with Durand'));
  });

  it('shows the opponent opened last, whichever answer lands last', async () => {
    const land: Record<string, (data: HeadToHead) => void> = {};
    await open([[match('1'), match('2', { opponentName: 'Durand', opponentSlug: 'durand' })]], {
      versus: (path) =>
        new Promise((done) => {
          land[path.split('/').pop()!] = (data) => done({ ok: true, data });
        }),
    });
    await press('Meetings with Dupont');
    await press('← Back to the match history');
    await press('Meetings with Durand');
    await act(async () => land['durand']!(met('Durand')));
    await act(async () => land['dupont']!(met('Dupont')));
    expect(document.body.textContent).toContain('Martin 1 · Durand 0');
  });

  it.each([
    ['a failed read', failed, 'Could not load the meetings.'],
    [
      'nothing to show',
      { ok: true, data: { shown: false } },
      'There is nothing to show for these two fighters.',
    ],
  ])('says so for %s', async (_case, answer, words) => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await open([[match('1')]], { versus: () => answer });
    await press('Meetings with Dupont');
    expect(document.querySelector('[role="status"]')?.textContent).toBe(words);
    logged.mockRestore();
  });
});
