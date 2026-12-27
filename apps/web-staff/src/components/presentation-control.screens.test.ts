// @vitest-environment jsdom
/**
 * The table referee's control of the presentation (rulings 1822, 1823, 1829, 1830), drawn in a DOM
 * as `MatchView` mounts it, in English unless a story says French.
 *
 * The final is next on Piste 1: Anna Verdier (red) against Chloé Marchand (blue). Four presses
 * present them; the start of the clock ends it, before any server answers.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { STEP_ARMS_MS } from '../hooks/use-step-guard';
import { boutStatusOnPad } from '../offline/pad-clock';
import { PresentationControl } from './PresentationControl';
import {
  FINAL,
  TEAMS,
  readBout,
  readLists,
  steps,
  draw,
  words,
  live,
  onScreen,
  notice,
  button,
  tapNow,
  tap,
  sent,
  serverAnswers,
  refusal,
  host,
  readStep,
  show,
  waitMs,
  type Drawn,
} from './presentation-control.fixtures';

describe('which bouts have the control', () => {
  it.each<[string, Drawn]>([
    ['the setting leaves the bout out', { match: { presentable: false } }],
    ['a copy kept before this change', { match: { presentable: undefined } }],
    ['the bout runs', { boutStatus: 'running' }],
    ['the bout is halted', { boutStatus: 'paused' }],
    ['the bout is over', { boutStatus: 'completed' }],
    ['the bout is locked', { match: { lockedAt: '2026-06-01T10:00:00Z' } }],
    ['the red side is to come', { match: { redRegistrationId: null } }],
    ['the blue side is to come', { match: { blueRegistrationId: null } }],
    ['the Event is over', { match: { eventOver: true } }],
  ])('none: %s', async (_name, page) => {
    await draw({ ...page, match: { presentationStep: 2, ...page.match } });
    expect(host.innerHTML).toBe('');
  });

  it('a kept copy with neither field does not throw', async () => {
    const { presentable: _presentable, presentationStep: _step, ...older } = FINAL;
    const control = createElement(PresentationControl, {
      match: older,
      boutStatus: 'scheduled',
      online: false,
      ordersRevealed: false,
      apiUrl: '',
      onStep: () => undefined,
      readBout,
      readLists,
    });
    await show(control);
    expect(host.innerHTML).toBe('');
  });

  it('goes with the tablet’s own clock: the server still says the bout is not started', async () => {
    await draw({ match: { presentationStep: 2 } });
    expect(words()).toContain('Stop');
    await draw({ boutStatus: boutStatusOnPad('scheduled', 'running') });
    expect(words()).toEqual([]);
    expect(host.querySelector('[data-testid="presentation-control"]')).toBeNull();
  });
});

describe('the four steps', () => {
  it('names what the screen shows and what comes next, and each press names its step', async () => {
    await draw();
    expect(words()).toEqual(['Present the Fighters']);

    await tap('Present the Fighters');
    expect(onScreen()).toBe('On the screen: Anna Verdier');
    expect(words()).toEqual(['Back', 'Next: Chloé Marchand', 'Stop']);
    expect(live(), '"Back" is off on the first step').toEqual(['Next: Chloé Marchand', 'Stop']);
    await tap('Back');

    await tap('Next: Chloé Marchand');
    expect(onScreen()).toBe('On the screen: Chloé Marchand');
    expect(live()).toEqual(['Back', 'Next: VS', 'Stop']);

    await tap('Next: VS');
    expect(onScreen()).toBe('On the screen: VS');
    expect(live()).toEqual(['Back', 'Next: comparison', 'Stop']);

    await tap('Next: comparison');
    expect(onScreen()).toBe('On the screen: comparison');
    expect(live(), 'the last step has no main button').toEqual(['Back', 'Stop']);

    await tap('Back');
    expect(onScreen()).toBe('On the screen: VS');
    await tap('Stop');
    expect(words()).toEqual(['Present the Fighters']);
    expect(sent()).toEqual([1, 2, 3, 4, 3, null]);
  });

  it('opens on the step that the server says, for a tablet that opens the bout in the middle', async () => {
    await draw({ match: { presentationStep: 3 } });
    expect(onScreen()).toBe('On the screen: VS');
  });

  it('two teams, by their names', async () => {
    await draw({ match: TEAMS });
    expect(words()).toEqual(['Present the teams']);
    await tap('Present the teams');
    expect(onScreen()).toBe('On the screen: Lyon Blades');
    expect(words()).toContain('Next: Dijon Sabres');
  });

  it('in French', async () => {
    await draw({ locale: 'fr' });
    await tap('Présenter les combattants');
    expect(onScreen()).toBe("À l'écran : Anna Verdier");
    expect(words()).toEqual(['Retour', 'Suivant : Chloé Marchand', 'Arrêter']);
    await tap('Suivant : Chloé Marchand');
    expect(words()).toContain('Suivant : VS');
    await tap('Suivant : VS');
    expect(words()).toContain('Suivant : comparaison');
  });

  // A read whose summary failed brings the bout with no name.
  it('a side with no name is said by its place, never by nothing', async () => {
    await draw({ match: { presentationStep: 1, redFighterName: '', blueFighterName: '' } });
    expect(onScreen()).toBe('On the screen: Fighter 1');
    expect(words()).toContain('Next: Fighter 2');
  });
});

describe('with no network', () => {
  it('every button is off, the screen says why, and a tap sends nothing', async () => {
    await draw({ online: false });
    expect(live()).toEqual([]);
    expect(notice()).toBe('The presentation needs the network.');
    await tap('Present the Fighters');

    await draw({ online: false, match: { presentationStep: 2 } });
    for (const name of words()) await tap(name!);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('in the middle of step 2: off, with the step it showed', async () => {
    await draw({ match: { presentationStep: 2 } });
    await draw({ online: false });
    expect(live()).toEqual([]);
    expect(onScreen()).toBe('On the screen: Chloé Marchand');
    await draw({ online: true });
    expect(live()).toEqual(['Back', 'Next: VS', 'Stop']);
    expect(notice()).toBeNull();
  });
});

describe('a press', () => {
  it('shows its step when the server took it, and a second tap meanwhile is no press', async () => {
    let answer!: (response: Response) => void;
    serverAnswers(() => new Promise<Response>((resolve) => (answer = resolve)));
    await draw({ match: { presentationStep: 1 } });
    await tap('Next: Chloé Marchand');
    expect(onScreen(), 'not before the server took it').toBe('On the screen: Anna Verdier');
    await tap('Next: Chloé Marchand');
    await tap('Stop');
    expect(sent()).toEqual([2]);

    await act(async () => answer(Response.json({ presentationStep: 2 })));
    expect(onScreen()).toBe('On the screen: Chloé Marchand');
    // Answered: the next tap counts again.
    await tap('Next: VS');
    expect(sent()).toEqual([2, 3]);
  });

  // The next step's button stands where the finger is: a double tap would skip a Fighter.
  it('a double tap is one step: the next one listens after half a second', async () => {
    await draw();
    await tap('Present the Fighters');
    await tapNow('Next: Chloé Marchand');
    waitMs(STEP_ARMS_MS - 1);
    await tapNow('Next: Chloé Marchand');
    expect(sent()).toEqual([1]);
    waitMs(1);
    await tapNow('Next: Chloé Marchand');
    expect(sent()).toEqual([1, 2]);
  });

  it.each([
    ['the server fails', refusal(500), 'The server did not answer. Try again.', false],
    ['no answer of the network', refusal(503), 'The server did not answer. Try again.', false],
    [
      'read-only mode',
      refusal(503, 'read_only_mode'),
      'MyClash is in maintenance. This cannot be saved for now — try again in a moment.',
      false,
    ],
    [
      'the PIN is disabled',
      refusal(403, 'staff_account_disabled'),
      "This tablet's staff account is disabled, so nothing will save. Ask an organiser.",
      false,
    ],
    [
      'the bout started on another tablet',
      refusal(409, 'presentation_not_waiting'),
      'This bout has started, or it is locked.',
      true,
    ],
    [
      'the organiser turned the setting off',
      refusal(409, 'presentation_not_offered'),
      'This bout is not presented any more.',
      true,
    ],
    [
      'the Event is over',
      refusal(403, 'event_results_frozen'),
      'This bout is not presented any more.',
      true,
    ],
  ] as const)('refused, %s: the step stays, and the screen says so', async (...story) => {
    const [, answer, said, stale] = story;
    serverAnswers(answer);
    await draw({ match: { presentationStep: 2 } });
    await tap('Next: VS');
    expect(onScreen()).toBe('On the screen: Chloé Marchand');
    expect(notice()).toBe(said);
    expect(steps).toEqual([]);
    // The bout is read again when its picture here is old, and only then: a read that meets the
    // failing server would take the bout off the pad.
    expect(readBout).toHaveBeenCalledTimes(stale ? 1 : 0);
    expect(readLists).toHaveBeenCalledTimes(stale ? 1 : 0);

    serverAnswers(() => Response.json({ presentationStep: 3 }));
    await tap('Next: VS');
    expect(notice(), 'a press that is taken clears it').toBeNull();
  });

  // The line stood beside live buttons, and said what was not true any more.
  it('a refusal goes when the network returns', async () => {
    serverAnswers(refusal(500));
    await draw({ match: { presentationStep: 2 } });
    await tap('Next: VS');
    await draw({ online: false });
    expect(notice()).toBe('The presentation needs the network.');
    await draw({ online: true });
    expect(notice()).toBeNull();
  });

  it('a refusal goes when the step changes: another tablet pressed', async () => {
    serverAnswers(refusal(500));
    await draw({ match: { presentationStep: 2 } });
    await tap('Next: VS');
    expect(notice()).toBe('The server did not answer. Try again.');
    await act(async () => readStep(3));
    expect(onScreen()).toBe('On the screen: VS');
    expect(notice()).toBeNull();
  });
});

describe('the next bout on the same screen', () => {
  it('has neither the refusal of the bout before it, nor its press on the way', async () => {
    serverAnswers(refusal(500));
    await draw();
    await tap('Present the Fighters');
    expect(notice()).toBe('The server did not answer. Try again.');
    serverAnswers(() => new Promise<Response>(() => undefined));
    await tap('Present the Fighters');

    await draw({ match: { id: 'bronze' } });
    expect(notice()).toBeNull();
    await tap('Present the Fighters');
    expect(vi.mocked(fetch).mock.calls.map(([url]) => url)).toEqual([
      '/api/v1/matches/final/presentation-step',
      '/api/v1/matches/bronze/presentation-step',
    ]);
  });
});

describe('the keyboard', () => {
  const key = (type: 'keydown' | 'keyup', init: KeyboardEventInit) =>
    new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init });

  it('Space is the clock’s: its release presses no button of the control', async () => {
    await draw({ match: { presentationStep: 1 } });
    const next = button('Next: Chloé Marchand');
    expect(next.dispatchEvent(key('keyup', { code: 'Space' })), 'cancelled').toBe(false);
    expect(next.dispatchEvent(key('keyup', { code: 'Enter' }))).toBe(true);
  });

  it('a held Enter is one press: its repeats are cancelled', async () => {
    await draw({ match: { presentationStep: 1 } });
    const next = button('Next: Chloé Marchand');
    expect(next.dispatchEvent(key('keydown', { code: 'Enter', repeat: true }))).toBe(false);
    expect(next.dispatchEvent(key('keydown', { code: 'Enter' }))).toBe(true);
  });

  it('a button that is off keeps the focus, so the clock’s Space is still heard', async () => {
    await draw({ match: { presentationStep: 2 } });
    button('Back').focus();
    await tap('Back');
    expect(button('Back').getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(button('Back'));
  });
});

/** The bout screen is drawn whole in `tests/a11y/pad-presentation.spec.ts`; its mount is pinned here. */
describe('its mount in the bout screen', () => {
  const view = readFileSync(join(__dirname, 'MatchView.tsx'), 'utf8');
  const mount = /<PresentationControl[\s\S]*?\/>/.exec(view)?.[0] ?? '';

  it('reads the tablet’s own clock, and a bout from the tablet’s copy has no network', () => {
    expect(mount).toContain('boutStatus={boutStatus}');
    // The pair that the tablet follows, which it holds only once both are declared.
    expect(mount).toContain('ordersRevealed={blind.pair !== null}');
    expect(mount).toContain("online={networkStatus === 'online' && readFromTabletAt === null}");
  });

  it('knows nothing of the queue', () => {
    expect(mount).not.toBe('');
    expect(mount).not.toMatch(/engine|sync|submit|press/i);
  });
});
