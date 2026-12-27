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
import { act, createElement, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PresentationStep } from '@myclash/types/presentation';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { STEP_ARMS_MS } from '../hooks/use-step-guard';
import { I18nProvider } from '../i18n/I18nProvider';
import { boutStatusOnPad } from '../offline/pad-clock';
import type { MatchInfo } from './MatchView';
import { PresentationControl } from './PresentationControl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const FINAL: MatchInfo = {
  id: 'final',
  matchNumberLabel: 'F',
  status: 'scheduled',
  redRegistrationId: 'reg-anna',
  blueRegistrationId: 'reg-chloe',
  redScore: 0,
  blueScore: 0,
  redFighterName: 'Anna Verdier',
  blueFighterName: 'Chloé Marchand',
  lockedAt: null,
  eventOver: false,
  presentable: true,
  presentationStep: null,
};
const TEAMS: Partial<MatchInfo> = {
  redRegistrationId: null,
  blueRegistrationId: null,
  redTeamId: 'team-lyon',
  blueTeamId: 'team-dijon',
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Dijon Sabres',
};

interface Drawn {
  match?: Partial<MatchInfo>;
  boutStatus?: string;
  online?: boolean;
  locale?: 'en' | 'fr';
}

let root: Root | null = null;
let host: HTMLDivElement;
let pageNow = 1_000_000;
const readBout = vi.fn();
const readLists = vi.fn();
const steps: (PresentationStep | null)[] = [];

/** The page around the control: it holds the step, as `app/matches/[matchId]/page.tsx` does. */
function Page({ match, boutStatus = 'scheduled', online = true }: Drawn) {
  const [step, setStep] = useState(match?.presentationStep ?? null);
  return createElement(PresentationControl, {
    match: { ...FINAL, ...match, presentationStep: step },
    boutStatus,
    online,
    apiUrl: '',
    onStep: (taken: PresentationStep | null) => {
      steps.push(taken);
      setStep(taken);
    },
    readBout,
    readLists,
  });
}

async function draw({ locale = 'en', ...page }: Drawn = {}) {
  if (!root) {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  }
  await act(async () =>
    root!.render(createElement(I18nProvider, { locale, children: createElement(Page, page) })),
  );
  // A hand taps a control that was drawn a moment ago.
  pageNow += STEP_ARMS_MS;
}

const words = () => [...host.querySelectorAll('button')].map((b) => b.textContent);
const live = () =>
  [...host.querySelectorAll('button')]
    .filter((b) => b.getAttribute('aria-disabled') !== 'true')
    .map((b) => b.textContent);
const onScreen = () => host.querySelector('[data-testid="presentation-on-screen"]')?.textContent;
const notice = () => host.querySelector('[data-testid="presentation-notice"]')?.textContent ?? null;
const button = (name: string) => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent === name);
  if (!found) throw new Error(`no button "${name}", but ${JSON.stringify(words())}`);
  return found;
};
const tapNow = (name: string) => act(async () => button(name).click());
async function tap(name: string) {
  pageNow += STEP_ARMS_MS;
  await tapNow(name);
}

/** The bodies of the presses, in order. */
const sent = () =>
  vi.mocked(fetch).mock.calls.map(([url, init]) => {
    expect(url).toBe('/api/v1/matches/final/presentation-step');
    expect(init?.method).toBe('POST');
    return (JSON.parse(init!.body as string) as { step: number | null }).step;
  });
const serverAnswers = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(answer())),
  );
const refusal = (status: number, code?: string) => () => Response.json({ code }, { status });

beforeEach(() => {
  vi.spyOn(performance, 'now').mockImplementation(() => pageNow);
  serverAnswers(() => Response.json({ presentationStep: 1 }));
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  steps.length = 0;
  readBout.mockClear();
  readLists.mockClear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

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
    root = createRoot((host = document.body.appendChild(document.createElement('div'))));
    const control = createElement(PresentationControl, {
      match: older,
      boutStatus: 'scheduled',
      online: false,
      apiUrl: '',
      onStep: () => undefined,
      readBout,
      readLists,
    });
    await act(async () =>
      root!.render(createElement(I18nProvider, { locale: 'en', children: control })),
    );
    expect(host.innerHTML).toBe('');
  });

  it('goes with the tablet’s own clock: the server still says the bout is not started', async () => {
    await draw({ match: { presentationStep: 2 } });
    expect(words()).toContain('Stop');
    await draw({ boutStatus: boutStatusOnPad('scheduled', 'running') });
    expect(host.innerHTML).toBe('');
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
    pageNow += STEP_ARMS_MS - 1;
    await tapNow('Next: Chloé Marchand');
    expect(sent()).toEqual([1]);
    pageNow += 1;
    await tapNow('Next: Chloé Marchand');
    expect(sent()).toEqual([1, 2]);
  });

  it.each([
    ['the server fails', refusal(500), 'The big screen did not change. Try again.', false],
    ['no answer of the network', refusal(503), 'The presentation needs the network.', false],
    [
      'the bout started on another tablet',
      refusal(409, 'presentation_not_waiting'),
      'This bout has started, or it is locked.',
      true,
    ],
    [
      'the organiser turned the setting off',
      refusal(409, 'presentation_not_offered'),
      'The big screen did not change. Try again.',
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
});

describe('the next bout on the same screen', () => {
  it('has neither the refusal of the bout before it, nor its press on the way', async () => {
    serverAnswers(refusal(500));
    await draw();
    await tap('Present the Fighters');
    expect(notice()).toBe('The big screen did not change. Try again.');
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
    expect(mount).toContain("online={networkStatus === 'online' && readFromTabletAt === null}");
  });

  it('knows nothing of the queue', () => {
    expect(mount).not.toBe('');
    expect(mount).not.toMatch(/engine|sync|submit|press/i);
  });
});
