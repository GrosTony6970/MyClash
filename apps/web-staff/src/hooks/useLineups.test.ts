import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { onPisteOf, type LineupRow } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db, type OutboxEntry } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { voidKeptLineups } from '../offline/kept-lineups';
import { postCorrection } from '../lib/correction-post';
import type { WhoStartsQuestion } from '../lib/fighter-picker';
import { questionFor } from './useFighterPicker';
import { lineupsAfter, useLineups } from './useLineups';
import { START, TEAM_BOUT, lineupRow } from './who-starts.fixtures';

/** What the hook drew: React's two hooks are stood in for (its effects run at once). */
const drawn: unknown[] = [];
vi.mock('react', () => ({
  useState: <T>(first: T) => [first, (next: T) => drawn.push(next)],
  useEffect: (effect: () => void) => {
    effect();
  },
}));

/**
 * What the screen shows of who is on (slice 2b, call 3): the merged Dexie copy and the queue,
 * never the raw answer. The pad has no React test setup: what the read gives is held here, and
 * the hook's wiring is pinned as text at the end.
 */
const LYON = 'team-lyon';
const API = 'https://api.test';
const LINEUPS = `${API}/api/v1/matches/bout-1/lineups`;

const row = (over: Partial<LineupRow> = {}): LineupRow => ({
  id: 'lu-1',
  teamId: LYON,
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2026-12-02T10:00:00.000Z',
  recordedAt: '2026-12-02T10:00:00.000Z',
  voided: false,
  ...over,
});
const CHLOE = { position: 3, teamSlotId: 'slot-chloe', name: 'Chloé' };

/** A fetch that answers `answer` and writes down what was asked. */
function server(answer: () => Response | Promise<Response>) {
  const asked: Array<{ url: string; credentials: unknown }> = [];
  const fetchFn = ((url: string, init?: RequestInit) => {
    asked.push({ url, credentials: init?.credentials });
    return Promise.resolve(answer());
  }) as typeof fetch;
  return { asked, fetchFn };
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const read = (fetchFn: typeof fetch, over: { teamBout?: boolean; askServer?: boolean } = {}) =>
  lineupsAfter({
    apiUrl: API,
    matchId: 'bout-1',
    teamBout: true,
    askServer: true,
    fetchFn,
    ...over,
  });

beforeEach(async () => {
  await db.reads.clear();
  await db.outbox.clear();
  drawn.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the requests of the line-ups', () => {
  it('asks nothing for an individual bout, and shows no row', async () => {
    const { asked, fetchFn } = server(() => json([row()]));
    expect(await read(fetchFn, { teamBout: false })).toEqual([]);
    expect(asked).toEqual([]);
  });

  it('asks the bout’s line-ups once per refresh of a team bout, with the session', async () => {
    const { asked, fetchFn } = server(() => json([row()]));

    await read(fetchFn);
    await read(fetchFn);

    expect(asked).toEqual([
      { url: LINEUPS, credentials: 'include' },
      { url: LINEUPS, credentials: 'include' },
    ]);
  });

  it('asks nothing when only the queue moved', async () => {
    const { asked, fetchFn } = server(() => json([row()]));
    await read(fetchFn, { askServer: false });
    expect(asked).toEqual([]);
  });
});

describe('what the screen shows', () => {
  it('is the merged copy, never the raw answer: an older raw row leaves the kept one', async () => {
    await keepList('bout-1', 'lineups', [
      row({ ...CHLOE, recordedAt: '2026-12-02T10:00:00.004Z' }),
    ]);
    const { fetchFn } = server(() => json([row()]));

    const shown = await read(fetchFn);

    expect(onPisteOf(shown, LYON)).toMatchObject({ name: 'Chloé' });
  });

  it('keeps what the server listed', async () => {
    const { fetchFn } = server(() => json([row()]));
    expect(onPisteOf(await read(fetchFn), LYON)).toMatchObject({ name: 'Anna' });
  });

  // A send's 2xx files its answer and leaves the queue (T3); the engine's count moves.
  it('shows the answer of a filed send before any new read', async () => {
    await keepList('bout-1', 'lineups', [row()]);
    const { asked, fetchFn } = server(() => json([row()]));
    await keepList('bout-1', 'lineups', [row({ id: 'lu-2', turn: 2, ...CHLOE })]);

    const shown = await read(fetchFn, { askServer: false });

    expect(asked).toEqual([]);
    expect(onPisteOf(shown, LYON)).toMatchObject({ name: 'Chloé' });
  });

  it('shows the queued change of fighter over the kept one', async () => {
    await keepList('bout-1', 'lineups', [row()]);
    const entry = {
      kind: 'lineup',
      clientUuid: 'tap-1',
      matchId: 'bout-1',
      sequence: 0,
      occurredAt: '2026-12-02T10:01:00.000Z',
      createdAt: 1_000,
      attempts: 0,
      lineup: { teamId: LYON, turn: 2, ...CHLOE },
    };
    await db.outbox.add(entry as unknown as OutboxEntry);
    const { fetchFn } = server(() => {
      throw new TypeError('Failed to fetch');
    });

    expect(onPisteOf(await read(fetchFn), LYON)).toMatchObject({ name: 'Chloé' });
  });

  // The Reset succeeded, and the read after it failed: Dexie says voided (ruling 1203). A 503 is
  // read as no network (`classifySyncFailure`), a 500 as a fault of the server: neither keeps the
  // list the server gave before over the kept one, as `listAfterRead` would.
  it.each([503, 500])('shows the kept list again after a read answered %i', async (status) => {
    const answers = [json([row()]), json({ detail: 'Unavailable' }, status)];
    const { fetchFn } = server(() => answers.shift()!);
    expect(onPisteOf(await read(fetchFn), LYON)).toMatchObject({ name: 'Anna' });

    await voidKeptLineups('bout-1');
    const shown = await read(fetchFn);

    expect(shown).toEqual([]);
    expect(onPisteOf(shown, LYON)).toBeNull();
  });

  it('shows the kept list with no network', async () => {
    await keepList('bout-1', 'lineups', [row()]);
    const { fetchFn } = server(() => {
      throw new TypeError('Failed to fetch');
    });

    expect(onPisteOf(await read(fetchFn), LYON)).toMatchObject({ name: 'Anna' });
  });

  it('shows nothing with no network on a bout the tablet never read', async () => {
    const { fetchFn } = server(() => {
      throw new TypeError('Failed to fetch');
    });
    expect(await read(fetchFn)).toEqual([]);
  });
});

describe('a store that refuses the kept list', () => {
  // The T2 fix round: the branch that fires leaves a trace, as the pad's other store failures do.
  it('is written to the console, and the screen shows what the tablet holds', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const transaction = db.transaction.bind(db) as (...args: unknown[]) => unknown;
    vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) =>
      args[0] === 'rw'
        ? Promise.reject(new Error('QuotaExceededError'))
        : transaction(...args)) as never);
    const { fetchFn } = server(() => json([row()]));

    expect(await read(fetchFn)).toEqual([]);

    expect(error).toHaveBeenCalledWith(
      '[pad] the line-up list could not be kept on the tablet',
      expect.objectContaining({ message: 'QuotaExceededError' }),
    );
  });
});

describe('the hook on a store that cannot read who is on', () => {
  // Closing B Minor 3: the line stayed as it was, in silence (an unhandled rejection).
  it('is written to the console, by each read, and draws nothing', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const transaction = db.transaction.bind(db) as (...args: unknown[]) => unknown;
    vi.spyOn(db, 'transaction').mockImplementation(((...args: unknown[]) =>
      args[0] === 'r'
        ? Promise.reject(new Error('DatabaseClosedError'))
        : transaction(...args)) as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json([row()]))),
    );

    useLineups(API, 'bout-1', { redTeamId: LYON, blueTeamId: 'team-paris' }, 3, 2);

    const unread = ['[pad] who is on could not be read on the tablet', expect.any(Error)];
    await vi.waitFor(() => expect(error.mock.calls).toEqual([unread, unread]));
    expect(drawn).toEqual([]);
  });
});

describe('the hook on a bout with no team (T2 fix round)', () => {
  const settled = () => new Promise((done) => setTimeout(done, 0));

  it('runs neither effect: no request, and nothing drawn again', async () => {
    const fetchFn = vi.fn(() => Promise.resolve(json([row()])));
    vi.stubGlobal('fetch', fetchFn);

    useLineups(API, 'bout-1', { redTeamId: null, blueTeamId: null }, 3, 2);
    await settled();

    expect(drawn).toEqual([]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('draws each read of a team bout', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.resolve(json([row()]))),
    );

    useLineups(API, 'bout-1', { redTeamId: LYON, blueTeamId: 'team-paris' }, 3, 2);

    await vi.waitFor(() => expect(drawn).toHaveLength(2));
  });
});

describe('ruling 1203, end to end', () => {
  // The official resets the bout online, and taps Start while the list read that follows is out;
  // that read meets a 503. The kept turn 1 must already be voided: "Who starts?" opens.
  it('the Reset answered 2xx, the next list read 503, then Start: "Who starts?" opens', async () => {
    await keepList('m1', 'lineups', [
      lineupRow(),
      lineupRow({ id: 'lu-2', teamId: 'team-paris', teamSlotId: 'slot-marc', name: 'Marc' }),
    ]);
    const answer503 = (() => Promise.resolve(new Response('{}', { status: 503 }))) as typeof fetch;
    let shown: Promise<unknown> | undefined;
    let asked: Promise<WhoStartsQuestion | null> | undefined;

    await postCorrection(
      () => Promise.resolve({ ok: true as const, data: {} }),
      () => voidKeptLineups('m1'),
      () => {
        const read = { apiUrl: 'https://api.test', matchId: 'm1', teamBout: true };
        shown = lineupsAfter({ ...read, askServer: true, fetchFn: answer503 });
        asked = questionFor(TEAM_BOUT, START);
      },
    );

    expect(await shown, 'the screen names nobody after the failed read').toEqual([]);
    expect((await asked)?.sides.map((side) => side.corner)).toEqual(['red', 'blue']);
  });
});

describe('the hook’s wiring', () => {
  const hook = readFileSync(join(__dirname, 'useLineups.ts'), 'utf8');
  const data = readFileSync(join(__dirname, 'useMatchScoringData.ts'), 'utf8');

  it('reads the server at each refresh, and the tablet alone when the engine’s count moves', () => {
    expect(hook).toMatch(/askServer: true[\s\S]*\}, \[apiUrl, matchId, teamBout, refreshKey\]\);/);
    expect(hook).toMatch(
      /askServer: false[\s\S]*\}, \[apiUrl, matchId, teamBout, pendingCount\]\);/,
    );
  });

  it('is read by the bout’s one reader, on the bout’s teams and the engine’s count', () => {
    expect(data).toContain(
      'const lineups = useLineups(apiUrl, matchId, args.teams, refreshKey, args.syncPendingCount);',
    );
    expect(data).toContain('    lineups,\n');
  });
});
