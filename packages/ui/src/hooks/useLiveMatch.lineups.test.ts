import type { SupabaseClient } from '@supabase/supabase-js';
import type { OnPiste } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DisplayMatch } from '../types/match-events';
import type { LiveMatchRead } from './live-match-read';
import { useLiveMatch } from './useLiveMatch';

/**
 * The TV and the organiser's live board follow who is on (slice 2b, call 10): the live channel
 * binds the line-ups, a change re-reads the bout, and a failed read of the line-ups keeps the last
 * name. React is stood in for (its effects run at once), and the reads are stubbed.
 */
const drawn: unknown[] = [];
vi.mock('react', () => ({
  useState: <T>(first: T) => [first, (next: T) => drawn.push(next)],
  useEffect: (effect: () => void) => {
    effect();
  },
  useRef: <T>(first: T) => ({ current: first }),
  useCallback: <T>(fn: T) => fn,
}));

const reads = vi.hoisted(() => ({ answers: [] as unknown[], asked: 0 }));
vi.mock('./live-match-read', async (original) => ({
  ...(await original<typeof import('./live-match-read')>()),
  readLiveMatch: async () => {
    reads.asked += 1;
    return reads.answers.shift() ?? { ok: false, error: { status: 0, message: 'no answer' } };
  },
}));

const ANNA: OnPiste = { position: 1, teamSlotId: 'slot-anna', name: 'Anna', removed: false };

const bout = (red: DisplayMatch['redOnPiste']): LiveMatchRead => ({
  ok: true,
  match: {
    id: 'm1',
    status: 'running',
    matchNumberLabel: 'M1',
    redScore: 0,
    blueScore: 0,
    redSideId: 'team-lyon',
    blueSideId: 'team-paris',
    winnerSideId: null,
    redFighterName: 'Lyon Blades',
    blueFighterName: 'Paris Rapiers',
    redColour: 'green',
    blueColour: 'violet',
    redLogoUrl: null,
    blueLogoUrl: null,
    startedAt: null,
    endedAt: null,
    redOnPiste: red,
    blueOnPiste: null,
  },
});

interface Binding {
  table: string;
  filter: string;
  handler: () => void;
}

/** A realtime client that writes down what the channel binds. */
function client(bound: Binding[]): SupabaseClient {
  const channel = {
    on: (_kind: string, config: { table: string; filter: string }, handler: () => void) => {
      bound.push({ table: config.table, filter: config.filter, handler });
      return channel;
    },
    subscribe: () => channel,
  };
  return {
    channel: () => channel,
    removeChannel: async () => 'ok',
  } as unknown as SupabaseClient;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The bouts the hook handed on, in order. */
const boutsDrawn = () =>
  drawn.filter((value): value is DisplayMatch => (value as DisplayMatch | null)?.id === 'm1');

beforeEach(() => {
  drawn.length = 0;
  reads.answers = [];
  reads.asked = 0;
  const noListener = { addEventListener: () => {}, removeEventListener: () => {} };
  vi.stubGlobal('document', { ...noListener, visibilityState: 'visible' });
  vi.stubGlobal('window', noListener);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the live channel of a bout', () => {
  it('binds the line-ups and the declared orders of this bout beside the six tables of its score', () => {
    const bound: Binding[] = [];
    useLiveMatch('http://api.test', 'm1', client(bound));

    expect(bound.map(({ table, filter }) => [table, filter])).toEqual([
      ['matches', 'id=eq.m1'],
      ['exchanges', 'match_id=eq.m1'],
      ['match_penalties', 'match_id=eq.m1'],
      ['match_score_corrections', 'match_id=eq.m1'],
      ['match_protests', 'match_id=eq.m1'],
      ['match_events', 'match_id=eq.m1'],
      ['match_lineups', 'match_id=eq.m1'],
      ['match_orders', 'match_id=eq.m1'],
    ]);
  });

  it('re-reads the bout once when its declared orders change (slice 5, ruling 1252)', async () => {
    const bound: Binding[] = [];
    reads.answers = [bout(null), bout(null)];
    useLiveMatch('http://api.test', 'm1', client(bound));
    await settle();
    expect(reads.asked).toBe(1);

    bound.find((binding) => binding.table === 'match_orders')!.handler();
    await settle();

    expect(reads.asked).toBe(2);
  });

  it('re-reads the bout when its line-ups change', async () => {
    const bound: Binding[] = [];
    reads.answers = [bout(null), bout(ANNA)];
    useLiveMatch('http://api.test', 'm1', client(bound));
    await settle();
    expect(reads.asked).toBe(1);

    bound.find((binding) => binding.table === 'match_lineups')!.handler();
    await settle();

    expect(reads.asked).toBe(2);
    expect(boutsDrawn().at(-1)?.redOnPiste).toEqual(ANNA);
  });
});

describe('who is on, after a failed read of the line-ups', () => {
  it("hands on Anna, not 'unknown'", async () => {
    reads.answers = [bout(ANNA), bout('unknown')];
    const live = useLiveMatch('http://api.test', 'm1', client([]));
    await settle();

    await live.refresh();

    expect(boutsDrawn().map((match) => match.redOnPiste)).toEqual([ANNA, ANNA]);
  });
});
