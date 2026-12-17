import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTranslator, en, fr } from '@myclash/i18n';
import type { ArmouryCallView, CallRoll, CallSeat } from '@myclash/types/armoury';
import type { Translate } from '../armoury-words';
import { DICE_SPIN_MS, DICE_TICK_MS } from './Dice';
import { FACE_STEP_MS, FighterRoll } from './FighterRoll';
import { PressBusy } from './press-busy';

/**
 * "Fighter by Fighter" (armoury plan, Task 4.1): the full screen where each Fighter rolls. Bout
 * m1: Lyon A (Anna 1, Ben 2, number 3 empty) against Dijon B (Xavier, Yann, Zoé). The stock is
 * Longsword, Rapier, Sabre: a weapon dice of 3 faces. The answers are fed by hand, as the page
 * would hand them down, and the clock is a fake one.
 */
const tEn = createTranslator(en);
const tFr = createTranslator(fr);

const seat = (team: 1 | 2, number: number, memberName: string | null): CallSeat => ({
  key: `m1:team-${team}:${number}`,
  matchId: 'm1',
  teamId: `team-${team}`,
  teamName: team === 1 ? 'Lyon A' : 'Dijon B',
  number,
  memberName,
  order: (team - 1) * 3 + number,
  initiative: [],
  weapon: null,
});
const SEATS = [
  seat(1, 1, 'Anna'),
  seat(1, 2, 'Ben'),
  seat(1, 3, null),
  seat(2, 1, 'Xavier'),
  seat(2, 2, 'Yann'),
  seat(2, 3, 'Zoé'),
];
const STOCK = [
  { name: 'Longsword', count: 2 },
  { name: 'Rapier', count: 2 },
  { name: 'Sabre', count: 2 },
];
const ANNA = { matchId: 'm1', teamId: 'team-1', number: 1 };

const row = (seq: number, s: CallSeat, more: Partial<CallRoll>): CallRoll => ({
  seq,
  matchId: s.matchId,
  teamId: s.teamId,
  number: s.number,
  kind: 'initiative',
  fixesSeq: null,
  face: null,
  faces: null,
  weapon: null,
  typed: false,
  ...more,
});

/** Call c1, no roll yet. */
const CALL: ArmouryCallView = {
  id: 'c1',
  startedAt: '2026-12-17T10:00:00.000Z',
  closedAt: null,
  seen: 0,
  bouts: [{ matchId: 'm1', redTeamId: 'team-1', blueTeamId: 'team-2', replaced: false }],
  seats: SEATS,
  rolls: [],
  stock: STOCK,
};

/** Every Fighter rolled once, all different, Anna highest: the weapons, Anna first. */
const ROLLED: ArmouryCallView = {
  ...CALL,
  seen: 6,
  seats: SEATS.map((s, at) => ({ ...s, initiative: [20 - at] })),
  rolls: SEATS.map((s, at) => row(at + 1, s, { face: 20 - at, faces: 20 })),
};

/** Anna's weapon press answered: Rapier (face 2) had none left, then Sabre (face 3). */
const ANNA_ROLLED: ArmouryCallView = {
  ...ROLLED,
  seen: 8,
  seats: ROLLED.seats.map((s, at) => (at === 0 ? { ...s, weapon: 'Sabre' } : s)),
  rolls: [
    ...ROLLED.rolls,
    row(7, SEATS[0]!, { kind: 'weapon', face: 2, faces: 3 }),
    row(8, SEATS[0]!, { kind: 'weapon', face: 3, faces: 3, weapon: 'Sabre' }),
  ],
};

/** What the page hands down as its notices (a refusal, "Try again"). */
const NOTICES = 'The notices';

let reduce = false;
let container: HTMLElement;
let root: Root;
const onRoll = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  reduce = false;
  // jsdom has no `matchMedia`.
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.useFakeTimers();
  onRoll.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(call: ArmouryCallView, busy = false, t: Translate = tEn) {
  act(() =>
    root.render(
      <PressBusy.Provider value={busy}>
        <FighterRoll call={call} onRoll={onRoll} notices={NOTICES} t={t} />
      </PressBusy.Provider>,
    ),
  );
}

const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
const button = (label: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === label);
const click = (label: string) => {
  const b = button(label);
  if (!b) throw new Error(`no button "${label}"`);
  act(() => b.click());
};
const byId = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent;
const facesSaid = () =>
  [...document.querySelectorAll('[data-testid="roll-face"]')].map((p) => p.textContent);
const wait = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

/**
 * The delays of the timers the screen set while `run` ran: the dice's own (its tick, its spin,
 * the step between faces). jsdom sets timers of its own when the focus moves: they are not these.
 */
function screenTimers(run: () => void): number[] {
  const timeout = vi.spyOn(globalThis, 'setTimeout');
  const interval = vi.spyOn(globalThis, 'setInterval');
  run();
  const delays = [...timeout.mock.calls, ...interval.mock.calls].map(([, ms]) => ms ?? 0);
  timeout.mockRestore();
  interval.mockRestore();
  return delays.filter((ms) => [DICE_TICK_MS, DICE_SPIN_MS, FACE_STEP_MS].includes(ms));
}

/** Opens the screen on `call`, presses "Roll", and feeds `answer` as the page would. */
function rollOn(call: ArmouryCallView, answer: ArmouryCallView) {
  render(call);
  click('Fighter by Fighter');
  click('Roll');
  render(call, true);
  // A browser drops the focus of a button that turns disabled; jsdom does it on a timer of its
  // own, which the fake clock holds.
  (document.activeElement as HTMLElement | null)?.blur();
  render(answer);
}

describe('"Fighter by Fighter"', () => {
  it('opens on the first Fighter by order; "Roll" sends her initiative alone', () => {
    render(CALL);
    click('Fighter by Fighter');
    expect(byId('roll-fighter')).toBe('Anna (1)');
    expect(dialog()?.textContent).toContain('Lyon A');
    expect(dialog()?.textContent).toContain('Initiative');
    expect(dialog()?.textContent).not.toContain('roll again');
    click('Roll');
    expect(onRoll.mock.calls).toEqual([[{ kind: 'initiative', seats: [ANNA] }]]);
  });

  it('a later read with another Fighter’s roll (a second tablet): her faces only', () => {
    const ben = row(9, SEATS[1]!, { kind: 'weapon', face: 1, faces: 3, weapon: 'Longsword' });
    rollOn(ROLLED, { ...ANNA_ROLLED, rolls: [...ANNA_ROLLED.rolls, ben] });
    wait(FACE_STEP_MS);
    wait(DICE_SPIN_MS);
    expect(facesSaid()).toEqual(['Rapier: none left']);
    expect(byId('dice-said')).toBe('Sabre');
    wait(FACE_STEP_MS);
    expect(byId('dice-said')).toBe('Sabre');
  });

  it('the dice turns, then stops on the saved face and says it', () => {
    const answer: ArmouryCallView = {
      ...CALL,
      seen: 1,
      seats: SEATS.map((s, at) => (at === 0 ? { ...s, initiative: [17] } : s)),
      rolls: [row(1, SEATS[0]!, { face: 17, faces: 20 })],
    };
    rollOn(CALL, answer);
    expect(byId('dice-said')).toBe('');
    wait(DICE_SPIN_MS);
    expect(byId('dice-face')).toBe('17');
    expect(byId('dice-said')).toBe('17');
    expect(byId('roll-fighter')).toBe('Anna (1)');
  });

  it('a weapon press: "Rapier: none left", then the next face, about a second apart', () => {
    rollOn(ROLLED, ANNA_ROLLED);
    expect(onRoll.mock.calls).toEqual([[{ kind: 'weapon', seats: [ANNA] }]]);
    wait(DICE_SPIN_MS);
    expect(byId('dice-said')).toBe('Rapier: none left');
    wait(FACE_STEP_MS - DICE_SPIN_MS);
    expect(facesSaid()).toEqual(['Rapier: none left']);
    expect(byId('dice-said')).toBe('');
    wait(DICE_SPIN_MS);
    expect(byId('dice-said')).toBe('Sabre');
  });

  it('shows the rows above the highest seq of the view it was sent from, not above `seen`', () => {
    // A bout deleted since took two rolls: `seen` counts 4, the highest seq is 6, and Anna's own
    // initiative is seq 5. Rows above `seen` would show her initiative 20 first.
    const rolls = ROLLED.rolls.map((r) => ({ ...r, seq: [5, 2, 3, 4, 1, 6][r.seq - 1]! }));
    const before = { ...ROLLED, seen: 4, rolls };
    const longsword = row(7, SEATS[0]!, { kind: 'weapon', face: 1, faces: 3, weapon: 'Longsword' });
    const seats = before.seats.map((s, at) => (at === 0 ? { ...s, weapon: 'Longsword' } : s));
    rollOn(before, { ...before, seen: 5, seats, rolls: [...rolls, longsword] });
    wait(DICE_SPIN_MS);
    expect(byId('dice-said')).toBe('Longsword');
    expect(facesSaid()).toEqual([]);
  });

  it('reduced motion: every face shows at once, and no timer of the dice is set', () => {
    reduce = true;
    expect(screenTimers(() => rollOn(ROLLED, ANNA_ROLLED))).toEqual([]);
    expect(facesSaid()).toEqual(['Rapier: none left']);
    expect(byId('dice-said')).toBe('Sabre');
  });

  it('with motion, the same press sets the dice’s timers (the case above can fail)', () => {
    expect(screenTimers(() => rollOn(ROLLED, ANNA_ROLLED))).toEqual(
      expect.arrayContaining([DICE_TICK_MS, DICE_SPIN_MS, FACE_STEP_MS]),
    );
  });

  it('"Next" brings the next Fighter of the queue, with the focus on "Roll"', () => {
    rollOn(ROLLED, ANNA_ROLLED);
    expect(document.activeElement?.textContent).toBe('Next');
    click('Next');
    expect(byId('roll-fighter')).toBe('Ben (2)');
    expect(dialog()?.textContent).toContain('Weapon');
    expect(document.activeElement?.textContent).toBe('Roll');
  });

  it('a press that failed shows her again, ready, under the page’s notices', () => {
    render(CALL);
    click('Fighter by Fighter');
    click('Roll');
    render(CALL, true);
    expect(button('Roll')?.getAttribute('aria-busy')).toBe('true');
    render(CALL);
    expect(byId('roll-fighter')).toBe('Anna (1)');
    expect(button('Roll')?.disabled).toBe(false);
    expect(dialog()?.textContent).toContain('The notices');
  });

  it('a tie she rolls again says so, EN and FR', () => {
    const tied = {
      ...ROLLED,
      seats: ROLLED.seats.map((s, at) => (at === 0 || at === 3 ? { ...s, initiative: [14] } : s)),
    };
    render(tied);
    click('Fighter by Fighter');
    expect(byId('roll-fighter')).toBe('Anna (1)');
    expect(dialog()?.textContent).toContain('Tied (14): roll again');
    // Her roll answered: she rolled, the line goes.
    click('Roll');
    const again = {
      ...tied,
      seats: tied.seats.map((s, at) => (at === 0 ? { ...s, initiative: [14, 11] } : s)),
      rolls: [...tied.rolls, row(7, SEATS[0]!, { face: 11, faces: 20 })],
    };
    render(again);
    expect(byId('roll-fighter')).toBe('Anna (1)');
    expect(dialog()?.textContent).not.toContain('roll again');
    click('Back to the list');
    render(tied, false, tFr);
    click('Combattant par combattant');
    expect(dialog()?.textContent).toContain('Égalité (14) : relancez');
  });

  it('nothing left to roll: the screen says so, the focus on "Back to the list"', () => {
    const lastOne = {
      ...ANNA_ROLLED,
      seats: ANNA_ROLLED.seats.map((s, at) =>
        at > 0 && at < 5 ? { ...s, weapon: 'Longsword' } : s,
      ),
    };
    // Zoé, the last of the queue, rolls a Rapier.
    const all = {
      ...lastOne,
      seats: lastOne.seats.map((s) => ({ ...s, weapon: s.weapon ?? 'Rapier' })),
      rolls: [
        ...lastOne.rolls,
        row(9, SEATS[5]!, { kind: 'weapon', face: 2, faces: 3, weapon: 'Rapier' }),
      ],
    };
    rollOn(lastOne, all);
    click('Next');
    expect(dialog()?.textContent).toContain('Nothing is left to roll in this call.');
    expect(document.activeElement?.textContent).toBe('Back to the list');
    click('Back to the list');
    expect(dialog()).toBeNull();
    // The focus goes back to a live button: opened again, the screen says the same.
    expect(document.activeElement?.textContent).toBe('Fighter by Fighter');
    expect(button('Fighter by Fighter')?.disabled).toBe(false);
  });

  it('fills the display on open, and leaves it on "Back to the list"', () => {
    const requestFullscreen = vi.fn(async () => undefined);
    const exitFullscreen = vi.fn(async () => undefined);
    Object.assign(document, { fullscreenEnabled: true, exitFullscreen });
    Object.assign(document.documentElement, { requestFullscreen });
    try {
      render(CALL);
      click('Fighter by Fighter');
      expect(requestFullscreen).toHaveBeenCalledTimes(1);
      Object.defineProperty(document, 'fullscreenElement', {
        value: document.documentElement,
        configurable: true,
      });
      act(() => {
        document.dispatchEvent(new Event('fullscreenchange'));
      });
      click('Back to the list');
      expect(exitFullscreen).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
      Object.assign(document, { fullscreenEnabled: undefined, exitFullscreen: undefined });
      Object.assign(document.documentElement, { requestFullscreen: undefined });
    }
  });

  it('a display already full before it opened stays full after "Back to the list"', () => {
    const requestFullscreen = vi.fn(async () => undefined);
    const exitFullscreen = vi.fn(async () => undefined);
    Object.assign(document, { fullscreenEnabled: true, exitFullscreen });
    Object.assign(document.documentElement, { requestFullscreen });
    Object.defineProperty(document, 'fullscreenElement', {
      value: document.documentElement,
      configurable: true,
    });
    try {
      render(CALL);
      click('Fighter by Fighter');
      click('Back to the list');
      expect([requestFullscreen.mock.calls.length, exitFullscreen.mock.calls.length]).toEqual([
        0, 0,
      ]);
    } finally {
      Object.defineProperty(document, 'fullscreenElement', { value: null, configurable: true });
      Object.assign(document, { fullscreenEnabled: undefined, exitFullscreen: undefined });
      Object.assign(document.documentElement, { requestFullscreen: undefined });
    }
  });

  it('a press that failed gives the focus back to "Roll"', () => {
    render(CALL);
    click('Fighter by Fighter');
    click('Roll');
    render(CALL, true);
    // A browser drops the focus of a button that turns disabled.
    (document.activeElement as HTMLElement | null)?.blur();
    render(CALL);
    expect(document.activeElement?.textContent).toBe('Roll');
  });

  it('another tablet’s correction of her weapon is not shown as her dice', () => {
    const set = row(9, SEATS[0]!, { kind: 'set', weapon: 'Longsword' });
    rollOn(ROLLED, { ...ANNA_ROLLED, rolls: [...ANNA_ROLLED.rolls, set] });
    wait(FACE_STEP_MS);
    wait(DICE_SPIN_MS);
    expect(byId('dice-said')).toBe('Sabre');
    wait(FACE_STEP_MS);
    expect(facesSaid()).toEqual(['Rapier: none left']);
    expect(byId('dice-said')).toBe('Sabre');
  });
});
