// @vitest-environment jsdom
/**
 * The pad over a server that refuses a bout's lists: the history, the card chips and the penalty list
 * say that they were not read, each in its own place, with a Retry. The score and the buttons stay, and
 * what the tablet holds stays listed. With no network and a copy on the tablet, the copy shows.
 */
import 'fake-indexeddb/auto';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DEFAULT_MATCH_FORMAT_CONFIG, DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMatchScoringData } from '../hooks/useMatchScoringData';
import { I18nProvider } from '../i18n/I18nProvider';
import { db } from '../offline/db';
import { useBoutEvents } from '../hooks/useBoutEvents';
import { PadBottomBar } from './PadBottomBar';
import { ScoringCenterControls } from './ScoringCenterControls';
import { ScoringColumn } from './ScoringColumn';

const API = 'http://api.test';
const NO_TEAMS = { redTeamId: null, blueTeamId: null };
const SUBMIT = { submitting: false };
const UNDO = {
  busy: false,
  error: null,
  notice: null,
  took: null,
  tookIsNews: false,
  undo: () => undefined,
};

const HIT = {
  id: 'x-1',
  sequence: 1,
  type: 'clean',
  voided: false,
  occurredAt: '2027-05-01T10:00:00Z',
  scoringSide: 'red',
  scoreDelta: 2,
  clockTimeMs: 12_000,
  round_number: 1,
};
const YELLOW = {
  id: 'c-1',
  registration_id: 'reg-red',
  card: 'yellow',
  voided: false,
  sequence: 2,
  issued_at: '2027-05-01T10:01:00Z',
};
const LIST = {
  id: 'cards',
  name: 'Cards',
  penalty_ruleset_entries: [
    {
      id: 'e-1',
      group_number: 1,
      ref_number: '1',
      short_name: 'Leaving the piste',
      description: '',
      sanctions: ['yellow', 'red'],
    },
  ],
};
let answers: Record<string, unknown>;
/** The last words of the addresses the server refuses, or that meet no network. */
let refused: string[];
let network: boolean;

type Props<T extends (props: never) => unknown> = Omit<Parameters<T>[0], 'scoring' | 'events'>;
/** What the pad hands its column and its centre beside the bout's events: a running bout, 5 for red. */
const COLUMN = {
  side: 'red',
  matchId: 'm1',
  protestLive: true,
  onProtestTap: async () => undefined,
  nextSequence: 3,
  syncEngine: null,
  boutSide: { kind: 'fighter', id: 'reg-red' },
  fighterName: 'Ada',
  score: 5,
  config: DEFAULT_SCORING_CONFIG,
  scoringEnabled: true,
  canScore: true,
  clockTimeMs: null,
  submit: SUBMIT,
  onPenaltyRecorded: () => undefined,
} as unknown as Props<typeof ScoringColumn>;
const CENTRE = {
  matchStatus: 'running',
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  config: DEFAULT_SCORING_CONFIG,
  redName: 'Ada',
  blueName: 'Mary',
  redSideId: 'reg-red',
  blueSideId: 'reg-blue',
  redColour: null,
  blueColour: null,
  canScore: true,
  startBlocked: false,
  clockState: null,
  clockLoading: false,
  clockError: null,
  pressesWaiting: false,
  heldPressNotice: null,
  onClockAction: () => undefined,
  submit: SUBMIT,
  doubles: 0,
  doublesLimit: null,
  swapBout: null,
} as unknown as Props<typeof ScoringCenterControls>;

const BAR = {
  redColour: null,
  blueColour: null,
  undo: UNDO,
  readOnly: false,
  clockState: null,
  clockLoading: false,
  pressesWaiting: false,
  onClockAction: () => undefined,
  isBestOf: false,
  duels: false,
  onEndRound: () => undefined,
  capReached: false,
  matchFormat: DEFAULT_MATCH_FORMAT_CONFIG,
  levelPending: null,
  onAdvanceLevelResolution: () => undefined,
} as unknown as Props<typeof PadBottomBar>;

/** The pad's centre, its bottom bar and one column, over its one reader. */
function Pad() {
  const scoring = useMatchScoringData({
    apiUrl: API,
    matchId: 'm1',
    teams: NO_TEAMS,
    duelCards: null,
    refreshKey: 0,
    config: DEFAULT_SCORING_CONFIG,
    scoringUnit: 'points',
    syncPendingCount: 0,
    syncRejectedCount: 0,
  });
  const events = useBoutEvents({
    scoring,
    redName: 'Ada',
    blueName: 'Mary',
    redSideId: 'reg-red',
    blueSideId: 'reg-blue',
    config: DEFAULT_SCORING_CONFIG,
  });
  return createElement(
    Fragment,
    null,
    createElement(ScoringColumn, { ...COLUMN, scoring }),
    createElement(ScoringCenterControls, { ...CENTRE, scoring, events }),
    createElement(PadBottomBar, { ...BAR, scoring, events }),
  );
}

let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all(db.tables.map((table) => table.clear()));
  refused = [];
  network = true;
  answers = {
    exchanges: [HIT],
    penalties: [YELLOW],
    protests: [],
    'penalty-ruleset': LIST,
    'penalty-scope': { accumulationScope: 'match', priors: {} },
  };
  vi.stubGlobal('fetch', async (url: string) => {
    if (!network) throw new TypeError('Failed to fetch');
    const what = url.split('/').pop()!;
    return refused.includes(what)
      ? new Response(JSON.stringify({ status: 500 }), { status: 500 })
      : Response.json(answers[what]);
  });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const said = () => host.textContent ?? '';
/** The reads go through the tablet's store, each at its own pace: waits until `holds` does. */
const settled = (holds: () => void) =>
  vi.waitFor(async () => {
    await act(() => new Promise<void>((done) => setTimeout(done, 5)));
    holds();
  });
const until = (words: string) => settled(() => expect(said()).toContain(words));
async function open() {
  await act(async () =>
    root.render(createElement(I18nProvider, { locale: 'en', children: createElement(Pad) })),
  );
}
/** The penalty list stands in the place of the hits, behind its own button. */
const openList = () =>
  act(async () =>
    host.querySelector<HTMLButtonElement>('[data-testid="penalty-panel-button"]')!.click(),
  );
const chip = (card: string) =>
  host.querySelector(`[data-testid="card-chip"][data-card="${card}"]`)!.textContent;
const buttons = () => host.querySelectorAll('[data-testid="clean-hit-button"]:not([disabled])');
const retry = (nth = 0) =>
  act(async () =>
    [...host.querySelectorAll('button')].filter((b) => b.textContent === 'Retry')[nth]!.click(),
  );

const HISTORY = 'The history of this match could not be loaded.';
const PENALTIES = 'The penalty list could not be loaded.';

describe('the pad whose lists were refused', () => {
  it('says so of the history and of the chips, keeps the score and the buttons, and Retry heals it', async () => {
    refused = ['exchanges', 'penalties'];
    await open();
    await until(HISTORY);
    expect(said()).not.toContain('Exchanges: 0');
    // The cards are a read of their own: its refusal can land after the hits'.
    await settled(() => expect(chip('yellow')).toBe('–'));
    expect(host.querySelector('[data-testid="scoring-column"] p')!.textContent).toBe('5');
    expect(buttons().length).toBeGreaterThan(0);

    refused = [];
    await retry();
    await until('Exchanges: 2');
    expect(said()).not.toContain(HISTORY);
    expect(chip('yellow')).toBe('1');
  });

  it('never says "no penalties configured" of a list it could not read', async () => {
    refused = ['penalty-ruleset'];
    await open();
    await openList();
    await until(PENALTIES);
    expect(said()).not.toContain('No penalty entries configured.');

    refused = [];
    await retry();
    await until('Leaving the piste');
    expect(said()).not.toContain(PENALTIES);
  });

  it('says it of a list that was read and is empty', async () => {
    answers['penalty-ruleset'] = { ...LIST, penalty_ruleset_entries: [] };
    await open();
    await openList();
    await until('No penalty entries configured.');
    expect(said()).not.toContain(PENALTIES);
  });
});

describe('the pad with no network', () => {
  it('shows the lists the tablet kept, and speaks of no failure', async () => {
    await open();
    await until('Exchanges: 2');
    await openList();
    await until('Leaving the piste');
    await act(async () => root.unmount());

    network = false;
    root = createRoot(host);
    await open();
    await until('Exchanges: 2');
    await openList();
    await until('Leaving the piste');
    expect(chip('yellow')).toBe('1');
    expect(said()).not.toContain(HISTORY);
    expect(said()).not.toContain(PENALTIES);
  });
});
