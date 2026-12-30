import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, vi } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchLiveView } from './match-live-view';
import {
  mapMatchRow,
  type ExchangeRow,
  type MatchPenaltyRow,
  type MatchSummary,
} from './match-row';

/** The real page of a finished bout, for the tests of its replay. Each test file mocks the network itself. */
export const BEAT = 800;
export const hit = (
  n: number,
  side: 'red' | 'blue' | null,
  points = 1,
  round = 1,
): ExchangeRow => ({
  id: `x${n}`,
  sequence: n,
  type: side ? 'clean' : 'double',
  voided: false,
  occurredAt: new Date(Date.UTC(2026, 11, 26, 10, 0, n)).toISOString(),
  clockTimeMs: null,
  scoringSide: side,
  scoreDelta: side && points,
  defenderDelta: null,
  round_number: round,
});
/** Léa, red, is 0–2 down and beats Marc 3–2. */
export const HITS = [hit(1, 'blue', 2), hit(2, 'red'), hit(3, null), hit(4, 'red'), hit(5, 'red')];
/** The board after each hit; the first is the start. */
export const BOARDS = ['0–0', '0–2', '1–2', '1–2', '2–2', '3–2'];
export const ROW: Record<string, unknown> = {
  id: 'm-1',
  status: 'completed',
  red_score: 3,
  blue_score: 2,
  current_round: 1,
  red_registration_id: 'reg-lea',
  blue_registration_id: 'reg-marc',
  winner_registration_id: 'reg-lea',
  end_reason: 'first_to_points',
};
/** Fields that the API sends and that the page's type does not name: nothing on the page says them. */
const ALSO_SENT = { tournamentName: 'Longsword Open', liceName: 'Piste 1', status: 'completed' };
export const SUMMARY: MatchSummary = {
  ...ALSO_SENT,
  roundCode: 'LSW-SF1',
  matchLabel: 'SF1',
  eventName: 'Open des Deux Rives',
  redSideId: 'reg-lea',
  blueSideId: 'reg-marc',
  redName: 'Léa Fontaine',
  blueName: 'Marc Petit',
  redClub: null,
  blueClub: null,
  eventTimezone: 'Europe/Paris',
  referees: [],
  bestOf: 1,
  phaseType: 'single_elim',
  matchFormat: null,
  scoringConfig: null,
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
};
export const closed = (round: number, redScore: number, blueScore: number, winner?: string) => ({
  round,
  redScore,
  blueScore,
  winnerColor: winner ?? (redScore > blueScore ? 'red' : 'blue'),
  endReason: 'first_to_points',
});
/** Léa 1–0, Marc 0–2, Léa 1–0. */
export const ROUND_HITS = [
  hit(1, 'red'),
  hit(2, 'blue', 1, 2),
  hit(3, 'blue', 1, 2),
  hit(4, 'red', 1, 3),
];
export const ROUNDS = {
  red_score: 1,
  blue_score: 0,
  current_round: 3,
  red_round_wins: 2,
  blue_round_wins: 1,
  rounds_json: [closed(1, 1, 0), closed(2, 0, 2), closed(3, 1, 0)],
};
export const BEST_OF_3 = { ...SUMMARY, bestOf: 3 };
const two = { count: 2, fightAll: false };
/** Two duels, and the extra one. */
export const DUELS: MatchSummary = {
  ...SUMMARY,
  bestOf: 2,
  matchFormat: {
    ...DEFAULT_MATCH_FORMAT_CONFIG,
    teamDuels: { pool: two, bracket: two, finals: two },
  },
};

/** What the server answers to the next read. */
/** `cards`: null when the server page could not read them. */
export const world = { row: ROW, exchanges: HITS, cards: [] as MatchPenaltyRow[] | null };

let host: HTMLDivElement;
let root: Root;
export const page = () => host;
/** An ink that was taken off leaves an empty attribute behind, which draws nothing. */
export const markup = () => host.innerHTML.replaceAll(' style=""', '');
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  world.cards = [];
  vi.useFakeTimers();
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

/** The late part is a module of its own, and so are the tools that draw: they land a moment after the page. */
export async function settle() {
  await act(async () => void (await import('./finished-bout')));
  await act(async () => void (await import('../../../../../src/lib/picture/card-picture')));
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
}

export async function open(
  row: object = {},
  exchanges = HITS,
  summary = SUMMARY,
  locale: 'en' | 'fr' = 'en',
) {
  world.row = { ...ROW, ...row };
  world.exchanges = exchanges;
  draw = (locale) => (
    <I18nProvider locale={locale}>
      <MatchLiveView
        matchId="m-1"
        eventSlug="test-event"
        initialMatch={mapMatchRow(world.row)}
        initialScorers={null}
        initialSummary={summary}
        initialExchanges={exchanges}
        initialCorrections={[]}
        initialPenalties={world.cards}
        initialProtests={[]}
        initialLineups={[]}
        initialHeadToHead={null}
        backHref="/e/test-event/home"
        backLabelKey="publicApp.tournament.backToEventHome"
        sharePath="/e/test-event/match/m-1"
      />
    </I18nProvider>
  );
  await redraw(locale);
  await settle();
}

let draw: (locale: 'en' | 'fr') => ReactNode;
/** The same page in another language, as the menu of the header does it; null: the page is left. */
export const redraw = async (locale: 'en' | 'fr' | null) => {
  await act(async () => root.render(locale && draw(locale)));
  await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
};

export async function wait(ms: number) {
  for (let left = ms; left > 0; left -= 100)
    await act(async () => vi.advanceTimersByTime(Math.min(100, left)));
}
export const text = (selector: string) => host.querySelector(selector)?.textContent ?? null;
export const button = (name: string) =>
  [...host.querySelectorAll('button')].find((one) => one.textContent === name);
export const click = (element: Element) =>
  act(async () => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));
export const line = () => host.querySelector('svg[role="img"]')!;
export const key = (name: string) =>
  act(async () => line().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true })));
export const listRow = (number: number) => host.querySelector(`li[data-event-number="${number}"]`)!;
export const board = () =>
  [...host.querySelectorAll('.motion-numeral')].map((one) => one.textContent).join('–');
export const lit = () =>
  host.querySelector('li[data-event-number].bg-background')?.getAttribute('data-event-number') ??
  null;
export const sentence = () => text('svg[role="img"] + p');
/** The line's own small score. */
export const small = () =>
  line().previousElementSibling!.lastElementChild!.textContent!.replace(':', '–');
export const counter = () => text('p.text-info');
export const chosen = () => text('[role="tab"][aria-selected="true"]');
/** The board, the line's own score, and the hit that is lit in the list. */
export const picture = () => [board(), small(), lit()];

export const play = () => click(button('Play')!);
/** What a screen reader is told at the end. It is taken away, so the page can be compared with before. */
export function takeSaid() {
  const said = [...host.querySelectorAll('[role="status"]')].filter((one) => one.textContent);
  const words = said.map((one) => one.textContent);
  for (const one of said) one.textContent = '';
  return words;
}
