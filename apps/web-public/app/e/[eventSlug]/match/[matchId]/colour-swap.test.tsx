// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoutScorers } from '@myclash/types/public-team';
import type { MatchSummary } from './match-row';
import { asked, LIVE, seen, SHARE, shared } from './picture-page.fixtures';
import {
  HITS,
  ROW,
  SUMMARY,
  click,
  listRow,
  open,
  page,
  settle,
  wait,
  world,
} from './replay-page.fixtures';

/**
 * A side's name goes with its side (ruling 1982). The live channel brings the bout with its sides exchanged, or with
 * another side, and the names are read later, or never: no paint puts a name on the side of the other one, and no
 * picture does.
 */
vi.mock(
  '../../../../../src/lib/picture/card-picture',
  async () => (await import('./picture-page.fixtures')).drawing,
);
type Push = (payload: unknown) => void;
const wire = vi.hoisted(() => ({
  status: null as ((status: string) => void) | null,
  on: {} as Record<string, Push>,
}));
vi.mock('../../../../../src/lib/supabase', () => {
  const channel = {
    on: (_kind: string, spec: { table: string; event: string }, handler: Push) => {
      wire.on[`${spec.event} ${spec.table}`] = handler;
      return channel;
    },
    subscribe: (callback: (status: string) => void) => {
      wire.status = callback;
      return channel;
    },
  };
  return { supabase: { channel: () => channel, removeChannel: async () => undefined } };
});
vi.mock('../../../../../src/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => null,
}));
vi.mock('../../../../../src/lib/api-url', () => ({ getPublicApiUrl: () => 'https://api.test' }));

/** Each read of the names that is out: the test says when it lands, and with what. */
let names: ((answer: MatchSummary | 'fails') => Promise<void>)[];
/** Who scored, as the server says it now. */
let scorers: BoutScorers;
const answer = (body: unknown, ok = true) =>
  new Response(JSON.stringify(body), { status: ok ? 200 : 503 });
const read = vi.fn((url: string): Promise<Response> => {
  if (url.endsWith('/summary'))
    return new Promise((resolve) =>
      names.push((said) =>
        act(async () => resolve(said === 'fails' ? answer({}, false) : answer(said))),
      ),
    );
  if (url.endsWith('/m-1')) return Promise.resolve(answer(world.row));
  if (url.endsWith('/exchanges')) return Promise.resolve(answer(world.exchanges));
  return Promise.resolve(answer(url.endsWith('/team-scorers') ? scorers : []));
});
beforeEach(() => {
  names = [];
  vi.stubGlobal('fetch', read);
});
afterEach(() => {
  watch?.disconnect();
  vi.unstubAllGlobals();
});

/** Léa was red and is blue: the server moves each side whole, with its score. */
const SWAPPED = {
  ...ROW,
  red_score: 2,
  blue_score: 3,
  red_registration_id: 'reg-marc',
  blue_registration_id: 'reg-lea',
};
const NAMES_SWAPPED: MatchSummary = {
  ...SUMMARY,
  redSideId: 'reg-marc',
  blueSideId: 'reg-lea',
  redName: 'Marc Petit',
  blueName: 'Léa Fontaine',
};
const BEFORE = '3 Léa Fontaine | 2 Marc Petit | 🏆 Léa Fontaine';
const AFTER = '2 Marc Petit | 3 Léa Fontaine | 🏆 Léa Fontaine';

/** The board: each score with the name under it, and the winner's line. */
const boardNames = () => {
  const sides = [...page().querySelectorAll('.motion-numeral')].map(
    (score) => `${score.textContent} ${score.nextElementSibling!.textContent}`,
  );
  const winner = [...page().querySelectorAll('p')].find((one) => one.textContent!.startsWith('🏆'));
  return [...sides, winner?.textContent ?? 'nobody'].join(' | ');
};
/** The board at every change of the page. */
let paints: Set<string>;
let watch: MutationObserver | null = null;
const watchPaints = () => {
  paints = new Set();
  watch = new MutationObserver(() => paints.add(boardNames()));
  watch.observe(page(), { subtree: true, childList: true, characterData: true, attributes: true });
};

const push = (row: Record<string, unknown>) => {
  world.row = row;
  return act(async () => wire.on['UPDATE matches']!({ new: row }));
};
/** The names are asked for 200 ms after the push. */
const askNames = async () => {
  await wait(300);
  await act(async () => vi.advanceTimersByTimeAsync(0));
};
/** Then the channel brings each hit, with its other colour. */
const pushHits = async () => {
  const other = { red: 'blue', blue: 'red' } as const;
  world.exchanges = HITS.map((one) => ({
    ...one,
    scoringSide: one.scoringSide && other[one.scoringSide],
  }));
  for (const one of world.exchanges)
    await act(async () =>
      wire.on['UPDATE exchanges']!({
        new: {
          id: one.id,
          match_id: 'm-1',
          sequence: one.sequence,
          type: one.type,
          voided: false,
          occurred_at: one.occurredAt,
          clock_time_ms: null,
          round_number: 1,
          corrected_exchange_id: null,
          first_striker_color: one.scoringSide,
          red_score_delta: one.scoringSide === 'red' ? one.scoreDelta : 0,
          blue_score_delta: one.scoringSide === 'blue' ? one.scoreDelta : 0,
        },
      }),
    );
};
/** The page was open before the end, so it still has its channel. */
const openThenEnd = async () => {
  await open(LIVE);
  await act(async () => wire.status?.('SUBSCRIBED'));
  await push(ROW);
  await settle();
  expect(boardNames()).toBe(BEFORE);
  watchPaints();
};
const LEA_FIRST = /^Léa Fontaine\. Marc Petit\. /u;

describe('the colours of a finished bout are exchanged', () => {
  it('while the names are read: the winner keeps their name in each paint, and the picture that is sent says it', async () => {
    await openThenEnd();
    await push(SWAPPED);
    expect(boardNames()).toBe(AFTER);
    await pushHits();
    await askNames();
    expect(names).toHaveLength(1);
    // The list too: hit 1 was Marc's, and hit 5 Léa's.
    expect(listRow(1).textContent).toContain('Marc Petit');
    expect(listRow(5).textContent).toContain('Léa Fontaine');

    await asked.at(-1)!.comes();
    await click(seen(SHARE)!);
    expect(shared.mock.calls).toEqual([[{ files: [asked.at(-1)!.file] }]]);
    expect(asked.at(-1)!.alt).toMatch(/^Léa Fontaine\. Marc Petit\. From 0–2 down to 3–2\. /u);

    const before = asked.length;
    await names[0]!(NAMES_SWAPPED);
    expect(boardNames()).toBe(AFTER);
    // The same picture: nothing is drawn again.
    expect(asked).toHaveLength(before);
    for (const { alt } of asked) expect(alt).toMatch(LEA_FIRST);
    expect(paints).toEqual(new Set([AFTER]));
  });

  it('and the read of the names fails: they are right for good', async () => {
    await openThenEnd();
    await push(SWAPPED);
    await pushHits();
    await askNames();
    await names[0]!('fails');
    await wait(60_000);
    expect(boardNames()).toBe(AFTER);
    expect(paints).toEqual(new Set([AFTER]));
    for (const { alt } of asked) expect(alt).toMatch(LEA_FIRST);
  });

  it('twice, and an answer of the first time comes after the second', async () => {
    await openThenEnd();
    await push(SWAPPED);
    await askNames();
    await push(ROW);
    expect(boardNames()).toBe(BEFORE);
    await names[0]!(NAMES_SWAPPED);
    expect(boardNames()).toBe(BEFORE);
    await askNames();
    await names[1]!(SUMMARY);
    expect(boardNames()).toBe(BEFORE);
    expect(paints).toEqual(new Set([BEFORE, AFTER]));
    for (const { alt } of asked) expect(alt).toMatch(LEA_FIRST);
  });
});

it('the server read the names before the swap and the bout after it: the page is right from its first paint', async () => {
  await open(SWAPPED);
  expect(boardNames()).toBe(AFTER);
});

describe('a bout in play', () => {
  const PLAYED = '3 Léa Fontaine | 2 Marc Petit | nobody';
  const PLAYED_SWAPPED = '2 Marc Petit | 3 Léa Fontaine | nobody';

  it('whose colours are exchanged says each name over its own score, in each paint', async () => {
    await open(LIVE);
    await act(async () => wire.status?.('SUBSCRIBED'));
    watchPaints();
    await push({ ...SWAPPED, ...LIVE });
    await askNames();
    await names[0]!('fails');
    expect(boardNames()).toBe(PLAYED_SWAPPED);
    expect([...paints].filter((one) => one !== PLAYED && one !== PLAYED_SWAPPED)).toEqual([]);
  });

  it('that is polled, with no channel, too: a poll reads no names', async () => {
    await open(LIVE);
    watchPaints();
    world.row = { ...SWAPPED, ...LIVE };
    await act(async () => wire.status?.('CHANNEL_ERROR'));
    await act(async () => vi.advanceTimersByTimeAsync(0));
    expect(names).toEqual([]);
    expect(boardNames()).toBe(PLAYED_SWAPPED);
    expect([...paints].filter((one) => one !== PLAYED && one !== PLAYED_SWAPPED)).toEqual([]);
  });
});

describe('a side is another one', () => {
  const REFILLED = { ...ROW, blue_registration_id: 'reg-tom' };

  it('has no name until the names are read: the page says so, and there is no picture', async () => {
    await openThenEnd();
    const before = asked.length;
    await push(REFILLED);
    expect(boardNames()).toBe('3 Léa Fontaine | 2 Fighter 2 | 🏆 Léa Fontaine');
    expect(seen(SHARE)).toBeUndefined();
    expect(asked).toHaveLength(before);

    await askNames();
    await names[0]!({ ...SUMMARY, blueSideId: 'reg-tom', blueName: 'Tom Mercier' });
    expect(boardNames()).toBe('3 Léa Fontaine | 2 Tom Mercier | 🏆 Léa Fontaine');
    expect(asked.at(-1)!.alt).toMatch(/^Léa Fontaine\. Tom Mercier\. /u);
    expect([...paints].filter((one) => /Marc/u.test(one))).toEqual([]);
  });
});

describe('who scored, on a level board', () => {
  const TEAMS = {
    red_score: 2,
    blue_score: 2,
    red_registration_id: null,
    blue_registration_id: null,
    winner_registration_id: null,
    red_team_id: 'team-cedres',
    blue_team_id: 'team-cygnes',
  };
  const TEAM_NAMES: MatchSummary = {
    ...SUMMARY,
    redSideId: 'team-cedres',
    blueSideId: 'team-cygnes',
    redName: 'Les Cèdres',
    blueName: 'Les Cygnes noirs',
  };
  const team = (name: string) => ({
    rows: [
      {
        ...{ name, position: 1, removed: false, fighterSlug: null, scored: 2, taken: 2 },
        byRound: [{ round: 1, scored: 2, taken: 2 }],
      },
    ],
    fromCards: [],
    fromCorrections: [],
    top: null,
  });
  const said = (red: string, blue: string): BoutScorers => ({
    rounds: [{ round: 1, red: 2, blue: 2, zeroed: false }],
    roundsWon: { red: 0, blue: 0 },
    duels: null,
    red: team(red),
    blue: team(blue),
  });
  /** Each table: the team's name, and who is in it. */
  const tables = () =>
    [...page().querySelectorAll('table')].map((table) => [
      table.querySelector('caption')!.textContent,
      /Anna|Tom/u.exec(table.textContent!)?.[0],
    ]);

  it('is read again after a swap: the scores are the same, and the teams are not', async () => {
    scorers = said('Anna Roussel', 'Tom Mercier');
    await open({ ...TEAMS, status: 'running', end_reason: null }, HITS, TEAM_NAMES);
    await act(async () => wire.status?.('SUBSCRIBED'));
    await push({ ...ROW, ...TEAMS });
    await settle();
    const right = [
      ['Les Cèdres', 'Anna'],
      ['Les Cygnes noirs', 'Tom'],
    ];
    expect(tables()).toEqual(right);

    scorers = said('Tom Mercier', 'Anna Roussel');
    const states: unknown[] = [];
    watch = new MutationObserver(() => states.push(tables()));
    watch.observe(page(), { subtree: true, childList: true, characterData: true });
    await push({
      ...ROW,
      ...TEAMS,
      ...{ red_team_id: 'team-cygnes', blue_team_id: 'team-cedres' },
    });
    await settle();
    expect(tables()).toEqual([...right].reverse());
    for (const one of states) expect([[], right, [...right].reverse()]).toContainEqual(one);
  });
});
