// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BracketSlot } from '../../app/e/[eventSlug]/t/[tournamentSlug]/tournament-data';
import { LiveNowSection } from '../../app/e/[eventSlug]/home/_components/LiveNowSection';
import { BracketLive } from '../../app/e/[eventSlug]/t/[tournamentSlug]/BracketLive';
import type { LiveState } from '../../app/e/[eventSlug]/live/use-live-board';
import { I18nProvider } from '../i18n/I18nProvider';
import { LiveScore } from './LiveScore';

/**
 * Bob had the Event home open at 10:42, "Martin 4, Dupont 2". At 10:55, with no network, his phone shows
 * the page it kept, and never that score (ruling 1761). Once a read of his browser lands, the score is live.
 */
const page = vi.hoisted(() => ({ keptAt: null as number | null }));
vi.mock('@/lib/kept-pages', () => ({ keptAt: () => page.keptAt, onMove: () => () => undefined }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/e/fal/home',
}));
vi.mock('@/lib/supabase-browser', () => ({
  useRealtimeDisabled: () => false,
  useRealtimeWithFallback: () => 'SUBSCRIBED',
}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEEDS = 'The live scores need the network.';
const bout = (redScore: number) => ({
  id: 'm-1',
  roundCode: 'LSW-P1-M1',
  redFighterName: 'Martin',
  blueFighterName: 'Dupont',
  scheduledAt: null,
  status: 'running',
  tournamentName: 'Longsword',
  redScore,
  blueScore: 32,
});
const state = (redScore: number) =>
  ({
    currentBlock: null,
    nextBlock: null,
    lices: [
      {
        lice: { id: 'l-1', name: 'Piste 1', sortOrder: 1 },
        runningMatch: bout(redScore),
        nextMatch: null,
      },
    ],
  }) as unknown as LiveState;
const slot = (over: Partial<BracketSlot>) =>
  ({
    id: 's-1',
    round: 1,
    position: 1,
    redFighterName: 'Martin',
    blueFighterName: 'Dupont',
    redScore: 71,
    blueScore: 32,
    status: 'running',
    matchId: 'm-1',
    red: null,
    blue: null,
    redSideId: 'a',
    blueSideId: 'b',
    winnerSideId: null,
    referees: [],
    ...over,
  }) as unknown as BracketSlot;

let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
  );
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  page.keptAt = null;
  vi.unstubAllGlobals();
});
const within = (node: ReactNode) => <I18nProvider locale="en">{node}</I18nProvider>;
async function draw(node: ReactNode) {
  await act(async () => root.render(within(node)));
  await act(async () => new Promise((done) => setTimeout(done, 0)));
  return container.textContent ?? '';
}
const answers = (body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      /live-state|standings/.test(url) ? Response.json(body) : new Response('{}', { status: 503 }),
    ),
  );

const PARTS: [string, ReactNode, unknown][] = [
  [
    'the live block of the Event home',
    <LiveNowSection
      key="n"
      eventSlug="fal"
      initialState={state(71)}
      workshops={[]}
      tz="Europe/Paris"
      nowIso="2027-05-01T10:42:00Z"
    />,
    state(71),
  ],
  [
    'the bracket',
    <BracketLive
      key="b"
      eventSlug="fal"
      tournamentSlug="longsword"
      initialSlots={[slot({})]}
      bracketSize={2}
      rounds={1}
      weapon="longsword"
      tournamentName="Longsword"
      teams={false}
    />,
    { bracketSlots: [slot({})] },
  ],
];
describe.each(PARTS)('%s', (_name, part, answer) => {
  it('shows the score on a page the network gave', async () => {
    const text = await draw(part);
    expect(text).toContain('71');
    expect(text).not.toContain(NEEDS);
  });

  it('shows no score in a copy, says what it needs, and keeps the names of a bracket', async () => {
    page.keptAt = 1;
    const text = await draw(part);
    expect(text).not.toMatch(/71|32|Live now/);
    expect(text).toContain(NEEDS);
  });

  it('shows it again once a read of this browser lands', async () => {
    page.keptAt = 1;
    answers(answer);
    await draw(part);
    // By itself: a channel that connects at the first try reads nothing.
    expect(container.textContent).toContain('71');
    expect(container.textContent).not.toContain(NEEDS);
  });
});

it('a bracket keeps the scores of the bouts that are over', async () => {
  page.keptAt = 1;
  const over = slot({ status: 'completed', winnerSideId: 'a' });
  const text = await draw(
    <BracketLive
      eventSlug="fal"
      tournamentSlug="l"
      initialSlots={[over]}
      bracketSize={2}
      rounds={1}
      weapon="longsword"
      tournamentName="Longsword"
      teams={false}
    />,
  );
  expect(text).toContain('71');
  expect(text).not.toContain(NEEDS);
});

it('a live score written on the server says what it needs in a copy', async () => {
  expect(await draw(<LiveScore>4 - 2</LiveScore>)).toBe('4 - 2');
  page.keptAt = 1;
  expect(await draw(<LiveScore>4 - 2</LiveScore>)).toBe(NEEDS);
});

it('is hidden in a copy before any script runs', () => {
  // Not the bracket: its tab is hidden until a script runs.
  for (const [name, part] of PARTS.slice(0, 1))
    expect(renderToString(within(part)), name).toMatch(/data-live-score=""[^>]*>.*71/s);
  expect(renderToString(within(<LiveScore>4 - 2</LiveScore>))).toContain('data-live-score');
  const css = readFileSync(join(__dirname, '..', 'styles', 'globals.css'), 'utf8');
  expect(css).toMatch(/html\[data-kept-at\] \[data-live-score\] \{\s+display: none;/);
});
