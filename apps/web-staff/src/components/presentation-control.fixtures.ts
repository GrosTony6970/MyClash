/**
 * The page around the pad's presentation control, for its two test files: it holds the step, as the bout
 * page does. The final is next on Piste 1: Anna Verdier (red) against Chloé Marchand (blue).
 */
import { act, createElement, useEffect, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PresentationStep } from '@myclash/types/presentation';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import { STEP_ARMS_MS } from '../hooks/use-step-guard';
import { I18nProvider } from '../i18n/I18nProvider';
import type { MatchInfo } from './MatchView';
import { PresentationControl } from './PresentationControl';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const FINAL: MatchInfo = {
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
export const TEAMS: Partial<MatchInfo> = {
  redRegistrationId: null,
  blueRegistrationId: null,
  redTeamId: 'team-lyon',
  blueTeamId: 'team-dijon',
  redFighterName: 'Lyon Blades',
  blueFighterName: 'Dijon Sabres',
};

export interface Drawn {
  match?: Partial<MatchInfo>;
  boutStatus?: string;
  online?: boolean;
  /** Both teams' declared orders are revealed on this tablet. */
  ordersRevealed?: boolean;
  locale?: 'en' | 'fr';
}

let root: Root | null = null;
export let host: HTMLDivElement;
let pageNow = 1_000_000;
export const readBout = vi.fn();
export const readLists = vi.fn();
export const steps: (PresentationStep | null)[] = [];

const page = { setStep: (_step: PresentationStep | null): void => undefined };
/** A read of the bout brings this step: another tablet pressed. */
export const readStep = (step: PresentationStep | null) => page.setStep(step);

/** The page around the control: it holds the step, as `app/matches/[matchId]/page.tsx` does. */
function Page({ match, boutStatus = 'scheduled', online = true, ordersRevealed = false }: Drawn) {
  const [step, setStep] = useState(match?.presentationStep ?? null);
  useEffect(() => void (page.setStep = setStep), []);
  return createElement(PresentationControl, {
    match: { ...FINAL, ...match, presentationStep: step },
    boutStatus,
    online,
    ordersRevealed,
    apiUrl: '',
    onStep: (taken: PresentationStep | null) => {
      steps.push(taken);
      setStep(taken);
    },
    readBout,
    readLists,
  });
}

export async function show(element: ReactElement, locale: 'en' | 'fr' = 'en') {
  if (!root) {
    host = document.body.appendChild(document.createElement('div'));
    root = createRoot(host);
  }
  await act(async () => root!.render(createElement(I18nProvider, { locale, children: element })));
}

export async function draw({ locale = 'en', ...page }: Drawn = {}) {
  await show(createElement(Page, page), locale);
  // A hand taps a control that was drawn a moment ago.
  pageNow += STEP_ARMS_MS;
}

/** The page's own clock goes on. */
export const waitMs = (ms: number) => void (pageNow += ms);

export const words = () => [...host.querySelectorAll('button')].map((b) => b.textContent);
export const live = () =>
  [...host.querySelectorAll('button')]
    .filter((b) => b.getAttribute('aria-disabled') !== 'true')
    .map((b) => b.textContent);
export const onScreen = () =>
  host.querySelector('[data-testid="presentation-on-screen"]')?.textContent;
export const notice = () =>
  host.querySelector('[data-testid="presentation-notice"]')?.textContent ?? null;
/** What a screen reader hears of the control when it changes. */
export const region = () => host.querySelector('[role="status"]');
export const place = () => host.querySelector<HTMLElement>('[data-testid="presentation-place"]');
export const button = (name: string) => {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent === name);
  if (!found) throw new Error(`no button "${name}", but ${JSON.stringify(words())}`);
  return found;
};
export const tapNow = (name: string) => act(async () => button(name).click());
export async function tap(name: string) {
  pageNow += STEP_ARMS_MS;
  await tapNow(name);
}

/** The bodies of the presses, in order. */
export const sent = () =>
  vi.mocked(fetch).mock.calls.map(([url, init]) => {
    expect(url).toBe('/api/v1/matches/final/presentation-step');
    expect(init?.method).toBe('POST');
    return (JSON.parse(init!.body as string) as { step: number | null }).step;
  });
export const serverAnswers = (answer: () => Response | Promise<Response>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn((_url: string, _init?: RequestInit) => Promise.resolve(answer())),
  );
export const refusal = (status: number, code?: string) => () => Response.json({ code }, { status });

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
