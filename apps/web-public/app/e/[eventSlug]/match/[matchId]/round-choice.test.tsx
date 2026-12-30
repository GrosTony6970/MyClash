// @vitest-environment jsdom
import { act, useLayoutEffect, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_MATCH_FORMAT_CONFIG } from '@myclash/types';
import { I18nProvider } from '../../../../../src/i18n/I18nProvider';
import { MatchEventFeed } from './match-event-feed';
import { mapMatchRow, type ExchangeRow, type MatchSummary } from './match-row';

/**
 * The line and the list of a bout of several rounds (ruling 1967): the hit that is lit on the line is
 * the one that is lit in the list, in every round, and a button for each round chooses the line.
 */
const SUMMARY: MatchSummary = {
  roundCode: 'LSW-SF1',
  matchLabel: 'SF1',
  redName: 'Léa Fontaine',
  blueName: 'Marc Petit',
  redClub: null,
  blueClub: null,
  eventTimezone: 'Europe/Paris',
  referees: [],
  bestOf: 3,
  phaseType: 'single_elim',
  matchFormat: null,
  scoringConfig: null,
  redColour: null,
  blueColour: null,
  redLogoUrl: null,
  blueLogoUrl: null,
};
const count = { count: 2, fightAll: false };
/** Two duels, and an extra one when they are level. */
const DUELS: MatchSummary = {
  ...SUMMARY,
  bestOf: 2,
  matchFormat: {
    ...DEFAULT_MATCH_FORMAT_CONFIG,
    teamDuels: { pool: count, bracket: count, finals: count },
  },
};

const hit = (n: number, round_number: number, scoringSide: 'red' | 'blue'): ExchangeRow => ({
  id: `x${n}`,
  sequence: n,
  type: 'clean',
  voided: false,
  occurredAt: `2026-12-26T10:0${n}:00Z`,
  clockTimeMs: null,
  scoringSide,
  scoreDelta: 1,
  defenderDelta: null,
  round_number,
});
/** Round 1: Léa 2–0. Round 2: Marc 0–1. Round 3: Léa 2–0. */
const HITS = [
  hit(1, 1, 'red'),
  hit(2, 1, 'red'),
  hit(3, 2, 'blue'),
  hit(4, 3, 'red'),
  hit(5, 3, 'red'),
];
const closed = (round: number, redScore: number, blueScore: number) => ({
  round,
  redScore,
  blueScore,
  winnerColor: redScore > blueScore ? 'red' : 'blue',
  endReason: 'first_to_points',
});
const ROUNDS = [closed(1, 2, 0), closed(2, 0, 1), closed(3, 2, 0)];
const ROW = {
  id: 'm-1',
  status: 'completed',
  red_score: 2,
  blue_score: 0,
  current_round: 3,
  red_round_wins: 2,
  blue_round_wins: 1,
  rounds_json: ROUNDS,
  end_reason: 'first_to_points',
};

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** Where the strip of the buttons stands before the browser paints for the first time. */
let scrolledTo: number | undefined;
function BeforePaint({ children }: { children: ReactNode }) {
  useLayoutEffect(() => {
    scrolledTo = document.querySelector('[role="tablist"]')?.scrollLeft;
  });
  return children;
}
const show = (row: object = {}, summary = SUMMARY, exchanges = HITS) =>
  act(async () =>
    root.render(
      <I18nProvider locale="en">
        <BeforePaint>
          <MatchEventFeed
            exchanges={exchanges}
            penalties={[]}
            corrections={[]}
            unread={{ hits: false, cards: false }}
            onRetry={() => undefined}
            protests={[]}
            match={mapMatchRow({ ...ROW, ...row })}
            summary={summary}
            redName="Léa Fontaine"
            blueName="Marc Petit"
            armed
            replay={{ shown: null, quiet: false, contentKey: null, onShow: () => undefined }}
          >
            {null}
          </MatchEventFeed>
        </BeforePaint>
      </I18nProvider>,
    ),
  );

const line = () => host.querySelector('svg[role="img"]');
const sentence = () => host.querySelector('[aria-live="polite"]')?.textContent;
const listRow = (number: number) => host.querySelector(`li[data-event-number="${number}"]`)!;
/** The rows of the list that are lit. */
const lit = () =>
  [...host.querySelectorAll('li[data-event-number].bg-background')].map((row) =>
    row.getAttribute('data-event-number'),
  );
const buttons = () => [...host.querySelectorAll('[role="tab"]')];
const chosen = () => host.querySelector('[role="tab"][aria-selected="true"]')?.textContent;

const press = (key: string) =>
  act(async () => line()!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
const pass = (number: number) =>
  act(async () => listRow(number).dispatchEvent(new MouseEvent('pointerover', { bubbles: true })));
const click = (element: Element) =>
  act(async () => element.dispatchEvent(new MouseEvent('click', { bubbles: true })));

describe('the line of a finished best of 3', () => {
  it('lights in the list the hit that it lights itself, in each round', async () => {
    await show();
    await press('End');
    expect(sentence()).toBe('#5 · Léa Fontaine 2 – Marc Petit 0');
    expect(lit()).toEqual(['5']);

    await click(buttons()[1]!);
    await press('End');
    expect(sentence()).toBe('#3 · Léa Fontaine 0 – Marc Petit 1');
    expect(lit()).toEqual(['3']);

    await click(buttons()[0]!);
    await press('End');
    expect(sentence()).toBe('#2 · Léa Fontaine 2 – Marc Petit 0');
    expect(lit()).toEqual(['2']);
  });

  it('is the last round first, and a button for each round changes it, with no hit lit', async () => {
    await show();
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Rounds');
    expect(buttons().map((one) => one.textContent)).toEqual(['1', '2', '3']);
    expect(chosen()).toBe('3');

    await press('End');
    await click(buttons()[1]!);
    expect([chosen(), lit()]).toEqual(['2', []]);
    expect(host.querySelectorAll('li[data-event-number]')).toHaveLength(5);
  });

  it('has its button in view before the first paint, in a strip that is wider than the phone', async () => {
    // Three buttons of 200 px in a strip of 300.
    const place = vi.spyOn(Element.prototype, 'getBoundingClientRect');
    place.mockImplementation(function (this: Element) {
      if (this.getAttribute('role') !== 'tab') return new DOMRect(0, 0, 300, 44);
      return new DOMRect(200 * (Number(this.textContent) - 1), 0, 200, 44);
    });
    await show();
    place.mockRestore();
    expect(scrolledTo).toBe(350);
  });

  it('a click on a hit of the list chooses its round; a mouse that passes over it does not', async () => {
    await show();
    await pass(1);
    expect(chosen()).toBe('3');
    expect(lit()).toEqual(['1']);
    expect(sentence()).not.toContain('#');

    await click(listRow(1));
    expect(chosen()).toBe('1');
    expect(sentence()).toBe('#1 · Léa Fontaine 1 – Marc Petit 0');
    expect(lit()).toEqual(['1']);
  });

  it('says so when the chosen round has no hit, and keeps its buttons', async () => {
    const rounds = [closed(1, 2, 0), { ...closed(2, 0, 0), endReason: 'duel_lost' }, ROUNDS[2]];
    await show(
      { rounds_json: rounds },
      SUMMARY,
      HITS.filter((one) => one.round_number !== 2),
    );
    await click(buttons()[1]!);
    // Its words are in the late part of the page.
    await act(async () => void (await import('./finished-bout')));
    expect(line()).toBeNull();
    expect(host.textContent).toContain('This round has no exchanges.');
    expect(buttons()).toHaveLength(3);
  });
});

describe('a series of duels', () => {
  it('names its buttons as the list of its duels does, the extra duel by its words', async () => {
    await show({}, DUELS);
    expect(host.querySelector('[role="tablist"]')?.getAttribute('aria-label')).toBe('Duels');
    expect(buttons().map((one) => one.textContent)).toEqual(['1', '2', 'Extra duel']);
  });
});

describe('a bout with nothing to choose', () => {
  it('of one round has no button, and a click on its list does nothing', async () => {
    await show({ current_round: 1, rounds_json: null }, { ...SUMMARY, bestOf: 1 });
    expect(buttons()).toHaveLength(0);
    await click(listRow(1));
    expect(lit()).toEqual([]);
  });

  it('that is not finished draws the round it stands on, with no button', async () => {
    const live = { status: 'running', current_round: 2, rounds_json: ROUNDS.slice(0, 1) };
    await show(live, SUMMARY, HITS.slice(0, 3));
    expect(buttons()).toHaveLength(0);
    await press('End');
    expect(sentence()).toBe('#3 · Léa Fontaine 0 – Marc Petit 1');
    expect(lit()).toEqual(['3']);
  });

  it('that is reopened drops the choice: finished again, it starts on its last round', async () => {
    await show();
    await click(buttons()[0]!);
    expect(chosen()).toBe('1');
    await show({ status: 'running', rounds_json: ROUNDS.slice(0, 2) });
    expect(buttons()).toHaveLength(0);
    await show();
    expect(chosen()).toBe('3');
  });
});
