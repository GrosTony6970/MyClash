// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GLIDE_MS } from '../../motion/lengths';
import { BracketView } from '../BracketView';
import type { BracketConfig, BracketSlotData } from './types';

/**
 * Moment 3: a bracket bout ends while the board is shown. The winner's score is stamped and the name
 * slides into the next card. One count for the whole board, the bronze bout too: more than three
 * changes in one paint are a catch-up, and nothing moves (call Q).
 */
const slot = (id: string, round: number, position: number, over: Partial<BracketSlotData> = {}) =>
  ({
    id,
    round,
    position,
    redFighterName: null,
    blueFighterName: null,
    redSideId: null,
    blueSideId: null,
    winnerSideId: null,
    redScore: null,
    blueScore: null,
    red: null,
    blue: null,
    status: 'scheduled',
    matchId: null,
    ...over,
  }) satisfies BracketSlotData;

const red = (name: string) => ({ redFighterName: name, redSideId: `reg-${name}` });
const blue = (name: string) => ({ blueFighterName: name, blueSideId: `reg-${name}` });
const won = (name: string) => ({
  status: 'completed',
  winnerSideId: `reg-${name}`,
  redScore: 5,
  blueScore: 3,
});

const SF1 = slot('sf1', 1, 1, { ...red('Ada'), ...blue('Mary') });
const SF2 = slot('sf2', 1, 2, { ...red('Grace'), ...blue('Emmy') });

/** A bracket of four with its bronze bout, before any bout and after one or two semi-finals. */
const BOARDS = {
  start: { slots: [SF1, SF2, slot('final', 2, 1)], bronze: slot('bronze', 2, 2) },
  oneSemi: {
    slots: [{ ...SF1, ...won('Ada') }, SF2, slot('final', 2, 1, red('Ada'))],
    bronze: slot('bronze', 2, 2, red('Mary')),
  },
  twoSemis: {
    slots: [
      { ...SF1, ...won('Ada') },
      { ...SF2, ...won('Grace') },
      slot('final', 2, 1, { ...red('Ada'), ...blue('Grace') }),
    ],
    bronze: slot('bronze', 2, 2, { ...red('Mary'), ...blue('Emmy') }),
  },
};

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

interface Board {
  slots: BracketSlotData[];
  bronze?: BracketSlotData | null;
}

const show = (
  { slots, bronze }: Board,
  armed = true,
  bracketConfig?: BracketConfig,
  weapon?: string | null,
) =>
  act(() =>
    root.render(
      <BracketView
        slots={slots}
        bronzeMatch={bronze}
        rounds={2}
        bracketConfig={bracketConfig}
        weapon={weapon}
        tournamentName="Sabre Open"
        redColor="red"
        blueColor="blue"
        armed={armed}
        t={(key) => key}
      />,
    ),
  );

/** `<card>: <text> <class>` for each part that moves, in the order of the page. */
const moving = () =>
  [...host.querySelectorAll('.motion-slide-in, .motion-stamp')].map((one) => {
    const card = one.closest('[data-bracket-slot-id]')?.getAttribute('data-bracket-slot-id');
    const move = one.classList.contains('motion-stamp') ? 'stamp' : 'slide';
    return `${card}: ${one.textContent} ${move}`;
  });

describe('a bracket board', () => {
  it('a finished semi-final: its winner is stamped, both names slide on, then all is still', () => {
    show(BOARDS.start);
    expect(moving()).toEqual([]);
    show(BOARDS.oneSemi);
    expect(moving()).toEqual(['sf1: 5 stamp', 'final: Ada slide', 'bronze: Mary slide']);
    act(() => vi.advanceTimersByTime(GLIDE_MS));
    expect(moving()).toEqual([]);
  });

  it('counts the bronze bout with the rest: two changes there and two elsewhere are four', () => {
    show({ ...BOARDS.oneSemi, bronze: slot('bronze', 2, 2) });
    show(BOARDS.twoSemis);
    expect(host.textContent).toContain('Emmy');
    expect(moving()).toEqual([]);
  });

  it('before the first read has landed, and at the read that lands, nothing moves (call O)', () => {
    show(BOARDS.start, false);
    show(BOARDS.oneSemi, false);
    expect(moving()).toEqual([]);
    show(BOARDS.start, false);
    show(BOARDS.oneSemi, true);
    expect(host.querySelector('[data-bracket-slot-id="final"]')?.textContent).toContain('Ada');
    expect(moving()).toEqual([]);
  });

  it('moves the same when the read sends the cards in another order', () => {
    show(BOARDS.start);
    show({ ...BOARDS.oneSemi, slots: [...BOARDS.oneSemi.slots].reverse() });
    expect(moving()).toEqual(['sf1: 5 stamp', 'final: Ada slide', 'bronze: Mary slide']);
  });

  it('another bracket in its place starts still, however few names it holds', () => {
    show(BOARDS.start);
    show({ slots: [slot('other', 1, 1, { ...red('Lise'), ...blue('Hedy') })] });
    expect(host.textContent).toContain('Hedy');
    expect(moving()).toEqual([]);
  });

  it('double elimination: a card of each lane moves, and only that card', () => {
    const lanes = { phaseType: 'double_elim', wbRounds: 1, lbRounds: 1 } as const;
    const board = [
      slot('wb', 1, 1, { ...red('Ada'), ...blue('Mary') }),
      slot('lb', 2, 1, red('Grace')),
      slot('gf', 3, 1),
    ];
    show({ slots: board }, true, lanes);
    show(
      {
        slots: [
          { ...board[0]!, ...won('Ada') },
          { ...board[1]!, ...blue('Mary') },
          slot('gf', 3, 1, red('Ada')),
        ],
      },
      true,
      lanes,
    );
    expect(moving()).toEqual(['wb: 5 stamp', 'lb: Mary slide', 'gf: Ada slide']);
  });
});

describe("a bracket card's bout code (ruling 1090)", () => {
  const codes = (weapon?: string | null) => {
    show({ slots: [SF1] }, true, undefined, weapon);
    return host.textContent!.match(/[A-Z]+-B-[A-Z0-9]+-M\d+/g);
  };

  it("starts with the weapon, or with the Tournament's name when there is none", () => {
    expect(codes('Longsword')).toEqual(['LSW-B-B1-M1']);
    expect(codes(null)).toEqual(['SAB-B-B1-M1']);
  });

  it('is not drawn while the weapon is not read yet', () => {
    expect(codes(undefined)).toBeNull();
  });
});
