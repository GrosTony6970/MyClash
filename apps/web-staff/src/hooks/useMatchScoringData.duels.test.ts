// @vitest-environment jsdom
/**
 * The scoring hook prices a team's card of a series of duels for its Fighter (slice 6 B6, ruling
 * 1244), the queued cards and the card a button shows. The hook loads every input in an effect (the
 * cards, the catalogue, the priors, the queue, the line-ups, the hits), so it is drawn in a DOM and
 * its effects run (`act`); the test asserts they landed before it reads a price. No network but
 * the stubbed server's answers.
 *
 * Lyon meets Paris in a Pool, 3 duels; duel 2 is open on the server. Anna's yellow in duel 1 is on
 * the server, keyed `slot:slot-anna`. Lyon picked Ben for duel 2. The tablet holds Ben's card in
 * duel 2, stamped, then a card of duel 2 with no stamp (an old row). The entry escalates yellow,
 * red, black: a default first card (yellow) cannot pass for a later one.
 */
import 'fake-indexeddb/auto';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Penalty } from '@myclash/ui';
import { db } from '../offline/db';
import type { DuelTeams } from '../offline/duel-card-key';
import {
  LEAVING,
  LYON,
  PARIS,
  POOL_DUELS,
  RULESET,
  pick,
  prior,
  queuedCard,
  stampOf,
} from '../offline/duel-cards.fixtures';
import { start } from '../offline/pad-series.fixtures';
import { TEAM_BOUT } from './who-starts.fixtures';
import { useMatchScoringData, type MatchScoringData } from './useMatchScoringData';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const API = 'http://api.test';
/** The bout's teams, one object for the whole draw (the hook keys its memo on it). */
const TEAMS = TEAM_BOUT;
const ENTRY = { ...LEAVING, ref_number: String(LEAVING.ref_number) };

/** The server's answers, by path. Anything else: no network. */
const ANSWERS: Record<string, unknown> = {
  '/api/v1/matches/m1/exchanges': [],
  '/api/v1/matches/m1/penalties': [],
  '/api/v1/matches/m1/score-corrections': [],
  '/api/v1/matches/m1/protests': [],
  '/api/v1/matches/m1/lineups': [pick('anna', 1), pick('ben', 2)],
  '/api/v1/matches/m1/penalty-ruleset': { id: 'cards', name: 'Cards', ...RULESET },
  '/api/v1/matches/m1/penalty-scope': {
    accumulationScope: 'match',
    priors: { [LYON]: [prior('slot:slot-anna')], [PARIS]: [] },
  },
};

function serve(url: string): Promise<Response> {
  const path = url.replace(API, '').split('?')[0]!;
  if (!(path in ANSWERS)) return Promise.reject(new Error(`no network: ${path}`));
  return Promise.resolve(new Response(JSON.stringify(ANSWERS[path]), { status: 200 }));
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let shown: MatchScoringData | null = null;

async function draw(
  duelCards: Parameters<typeof useMatchScoringData>[0]['duelCards'],
  teams: DuelTeams = TEAMS,
) {
  function Probe() {
    shown = useMatchScoringData({
      apiUrl: API,
      matchId: 'm1',
      teams,
      duelCards,
      refreshKey: 0,
      config: DEFAULT_SCORING_CONFIG,
      scoringUnit: 'points',
      syncPendingCount: 0,
      syncRejectedCount: 0,
    });
    return null;
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  await act(async () => root!.render(createElement(Probe)));
}

/** Lets the effects' reads land; fails as "not loaded" if they never do. */
async function loaded(picks = 2): Promise<MatchScoringData> {
  for (let tries = 0; tries < 100; tries += 1) {
    const now = shown;
    // Two cards queued, both priced (a null prior list prices none), and Lyon's picks read.
    if (now && now.pendingPenalties.length === 2 && now.unpricedCards === 0) {
      if (now.lineups.length === picks) return now;
    }
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  throw new Error('not loaded: the priors, the queue or the line-ups never landed');
}

let ben: ReturnType<typeof queuedCard>;
let old: ReturnType<typeof queuedCard>;

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear(), db.synced.clear()]);
  ANSWERS['/api/v1/matches/m1/lineups'] = [pick('anna', 1), pick('ben', 2)];
  ANSWERS['/api/v1/matches/m1/penalties'] = [];
  ANSWERS['/api/v1/matches/m1/penalty-scope'] = {
    accumulationScope: 'match',
    priors: { [LYON]: [prior('slot:slot-anna')], [PARIS]: [] },
  };
  ben = queuedCard(2, { stamp: stampOf('ben') });
  old = queuedCard(2);
  await db.outbox.bulkAdd([ben, old]);
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => serve(url)),
  );
});
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  shown = null;
  vi.unstubAllGlobals();
});

describe('a series of duels: a team’s card counts for its Fighter', () => {
  it('prices Ben’s queued card yellow (his first) and the unstamped one red (his second)', async () => {
    await draw({ plan: POOL_DUELS, currentRound: 2 });

    const scoring = await loaded();

    const byId = new Map(scoring.pendingPenalties.map((row) => [row.client_uuid, row.card]));
    expect(byId.get(ben.clientUuid)).toBe('yellow');
    expect(byId.get(old.clientUuid)).toBe('red');
  });

  it('the button of Lyon’s card in duel 2 says black: Ben’s third', async () => {
    await draw({ plan: POOL_DUELS, currentRound: 2 });

    const scoring = await loaded();

    expect(scoring.resolveCard(ENTRY, LYON)).toBe('black');
    // Paris has no offence: its first.
    expect(scoring.resolveCard(ENTRY, PARIS)).toBe('yellow');
  });

  it('after "Start duel 3" with Chloé picked, the button says yellow: Chloé’s first', async () => {
    ANSWERS['/api/v1/matches/m1/lineups'] = [pick('anna', 1), pick('ben', 2), pick('chloe', 3)];
    await db.outbox.add(start(3));
    await draw({ plan: POOL_DUELS, currentRound: 2 });

    const scoring = await loaded(3);

    // The duel open now is the queued 3 (the write's rule), and Chloé is on: her own count. Per
    // team it would be Lyon's fourth offence, a black.
    expect(scoring.resolveCard(ENTRY, LYON)).toBe('yellow');
    // The cards queued before "Start duel 3" stay of duel 2: Ben's.
    const byId = new Map(scoring.pendingPenalties.map((row) => [row.client_uuid, row.card]));
    expect([byId.get(ben.clientUuid), byId.get(old.clientUuid)]).toEqual(['yellow', 'red']);
  });

  it('with no duels the same rows count per team (ruling 976)', async () => {
    await draw(null);

    const scoring = await loaded();

    const byId = new Map(scoring.pendingPenalties.map((row) => [row.client_uuid, row.card]));
    expect(byId.get(ben.clientUuid)).toBe('red');
    expect(byId.get(old.clientUuid)).toBe('black');
  });
});

/** A yellow of Lyon the server holds, given in duel `duel`, as `GET …/penalties` lists it. */
const serverYellow = (id: string, duel: number, over: Partial<Penalty> = {}): Penalty => ({
  id,
  client_uuid: `server-${id}`,
  sequence: duel,
  registration_id: null,
  team_id: LYON,
  card: 'yellow',
  source: 'ruleset',
  short_name: LEAVING.short_name,
  reason: null,
  score_delta: 0,
  round_number: duel,
  causes_match_forfeit: false,
  voided: false,
  group_number: LEAVING.group_number,
  ...over,
});

/** Lets the reads land with nothing queued: `cards` server cards and `picks` line-up rows. */
async function cardsRead(cards: number, picks: number): Promise<MatchScoringData> {
  for (let tries = 0; tries < 100; tries += 1) {
    const now = shown;
    // The cards and the priors land in one answer (`usePenalties`), so a read card means read priors.
    if (now && now.activePenalties.length === cards && now.lineups.length === picks) return now;
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  }
  throw new Error('not loaded: the cards or the line-ups never landed');
}

/** A bracket of 3 duels: level after 3, an extra duel (duel 4) that any member may fight. */
const BRACKET_DUELS = { rounds: 3, fightAll: false, extra: true, duels: true };

describe('the card chips of a series of duels count the Fighter on the piste (call 48)', () => {
  beforeEach(async () => {
    await db.outbox.clear();
  });

  it('Anna’s yellow of duel 1: in duel 2 Lyon’s yellow chip reads 0, for Ben', async () => {
    ANSWERS['/api/v1/matches/m1/penalties'] = [serverYellow('anna-1', 1)];
    await draw({ plan: POOL_DUELS, currentRound: 2 });

    const scoring = await cardsRead(1, 2);

    // The button's own count: Ben has no offence. Per team it would read 1.
    expect(scoring.countFor(LYON, 'yellow')).toBe(0);
    expect(scoring.resolveCard(ENTRY, LYON)).toBe('yellow');
  });

  it('Anna back on in the extra duel: her chip reads 1, not the team’s 2', async () => {
    ANSWERS['/api/v1/matches/m1/lineups'] = [
      pick('anna', 1),
      pick('ben', 2),
      pick('chloe', 3),
      pick('anna', 4),
    ];
    ANSWERS['/api/v1/matches/m1/penalties'] = [
      serverYellow('anna-1', 1),
      serverYellow('chloe-3', 3),
    ];
    ANSWERS['/api/v1/matches/m1/penalty-scope'] = {
      accumulationScope: 'match',
      priors: { [LYON]: [prior('slot:slot-anna'), prior('slot:slot-chloe')], [PARIS]: [] },
    };
    await draw({ plan: BRACKET_DUELS, currentRound: 4 });

    const scoring = await cardsRead(2, 4);

    expect(scoring.countFor(LYON, 'yellow')).toBe(1);
    expect(scoring.countFor(LYON, 'red')).toBe(0);
  });

  it('a relay team bout keeps the team’s count (ruling 976)', async () => {
    ANSWERS['/api/v1/matches/m1/penalties'] = [serverYellow('anna-1', 1), serverYellow('ben-1', 1)];
    await draw(null);

    const scoring = await cardsRead(2, 2);

    expect(scoring.countFor(LYON, 'yellow')).toBe(2);
    expect(scoring.countFor(PARIS, 'yellow')).toBe(0);
  });

  it('an individual bout keeps the Fighter’s count, by Registration', async () => {
    const solo = { registration_id: 'reg-red', team_id: null };
    ANSWERS['/api/v1/matches/m1/penalties'] = [
      serverYellow('red-1', 1, solo),
      serverYellow('red-2', 1, solo),
      serverYellow('red-3', 1, { ...solo, voided: true }),
    ];
    const individual = { redTeamId: null, blueTeamId: null };
    await draw(null, individual);

    const scoring = await cardsRead(2, 0);

    expect(scoring.countFor('reg-red', 'yellow')).toBe(2);
    expect(scoring.countFor(null, 'yellow')).toBe(0);
  });
});
