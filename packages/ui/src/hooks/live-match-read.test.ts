import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CLOCK_WAIT_MS, isPassingFailure, readLiveMatch } from './live-match-read';

const API = 'https://api.example.test';
const ID = 'match-1';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers each of the six reads by its path suffix. */
function api(answers: Record<string, () => Response>) {
  return vi.fn(async (url: string) => {
    const route = Object.keys(answers).find((suffix) => url.endsWith(suffix));
    if (!route) throw new Error(`unexpected read ${url}`);
    return answers[route]!();
  });
}

describe('readLiveMatch — the six reads behind a live scoreboard', () => {
  it('reads the bout, its cards, its score corrections, its protests, its exchanges and its clock with the login, never from a cache', async () => {
    const fetchImpl = api({
      '/display': () => json({ id: ID, hiddenFromPublic: true }),
      '/penalties': () => json([{ id: 'p' }]),
      '/score-corrections': () => json([{ id: 'c' }]),
      '/protests': () => json([{ id: 'pr' }]),
      '/exchanges': () => json([{ id: 'x' }]),
      '/clock': () => json({ status: 'paused', activeMs: 1000, runningFrom: null }),
    });

    const read = await readLiveMatch(API, ID, fetchImpl as never);

    const paths = ['display', 'penalties', 'score-corrections', 'protests', 'exchanges', 'clock'];
    for (const path of paths) {
      expect(fetchImpl).toHaveBeenCalledWith(`${API}/api/v1/matches/${ID}/${path}`, {
        cache: 'no-store',
        credentials: 'include',
      });
    }
    expect(read).toEqual({
      ok: true,
      match: { id: ID, hiddenFromPublic: true },
      penalties: [{ id: 'p' }],
      corrections: [{ id: 'c' }],
      protests: [{ id: 'pr' }],
      exchanges: [{ id: 'x' }],
      clock: { status: 'paused', activeMs: 1000, runningFrom: null },
    });
  });

  it('keeps what it has for a side read that failed', async () => {
    const read = await readLiveMatch(
      API,
      ID,
      api({
        '/display': () => json({ id: ID }),
        '/penalties': () => json({ detail: 'x' }, 500),
        '/score-corrections': () => json({ detail: 'x' }, 500),
        '/protests': () => json({ detail: 'x' }, 500),
        '/exchanges': () => json([]),
        '/clock': () => json({ detail: 'x' }, 503),
      }) as never,
    );

    expect(read).toEqual({ ok: true, match: { id: ID }, exchanges: [] });
  });

  it("reports a refused bout in the API's own words, detail first", async () => {
    const read = await readLiveMatch(
      API,
      ID,
      api({
        '/display': () => json({ detail: 'Match not found', message: 'other' }, 404),
        '/penalties': () => json([]),
        '/score-corrections': () => json([]),
        '/protests': () => json([]),
        '/exchanges': () => json([]),
        '/clock': () => json({ detail: 'x' }, 404),
      }) as never,
    );

    expect(read).toEqual({ ok: false, error: { status: 404, message: 'Match not found' } });
  });

  it('reports a network failure as status 0', async () => {
    const read = await readLiveMatch(
      API,
      ID,
      vi.fn(() => Promise.reject(new TypeError('fetch failed'))) as never,
    );

    expect(read).toEqual({ ok: false, error: { status: 0, message: 'fetch failed' } });
  });
});

/**
 * The table starts the bout while the bout's own read fails. The clock is another request, and a TV
 * that presents the Fighters must hear it (ruling 1829).
 */
describe('readLiveMatch — the clock beside a failed read of the bout', () => {
  const RUNNING = { status: 'running', activeMs: 0, runningFrom: '2027-03-13T09:00:00.000Z' };
  const lost = () => {
    throw new TypeError('fetch failed');
  };
  const besides = {
    '/penalties': () => json([]),
    '/score-corrections': () => json([]),
    '/protests': () => json([]),
    '/exchanges': () => json([]),
    '/clock': () => json(RUNNING),
  };

  it('is handed on when the bout is refused', async () => {
    const display = { '/display': () => json({ detail: 'lost' }, 500) };
    expect(await readLiveMatch(API, ID, api({ ...besides, ...display }) as never)).toEqual({
      ok: false,
      error: { status: 500, message: 'lost' },
      clock: RUNNING,
    });
  });

  it('is handed on when the request of the bout is lost, and other requests with it', async () => {
    const answers = { ...besides, '/display': lost, '/penalties': lost };
    expect(await readLiveMatch(API, ID, api(answers) as never)).toEqual({
      ok: false,
      error: { status: 0, message: 'fetch failed' },
      clock: RUNNING,
    });
  });

  it('is not waited for when it hangs: the failure is said', async () => {
    vi.useFakeTimers();
    const answers = api({ ...besides, '/display': lost });
    const hangs = (url: string) =>
      url.endsWith('/clock') ? new Promise<Response>(() => {}) : answers(url);
    const read = readLiveMatch(API, ID, hangs as never);
    await vi.advanceTimersByTimeAsync(CLOCK_WAIT_MS);
    expect(await read).toEqual({ ok: false, error: { status: 0, message: 'fetch failed' } });
    vi.useRealTimers();
  });
});

describe('isPassingFailure', () => {
  it.each([0, 408, 429, 500, 502, 503, 504])('%i says nothing of the bout', (status) => {
    expect(isPassingFailure(status)).toBe(true);
  });
  it.each([400, 401, 403, 404, 410, 422])('%i refuses it', (status) => {
    expect(isPassingFailure(status)).toBe(false);
  });
});

/**
 * `pnpm db:realtime-bindings` holds the other direction (a bound table must be
 * published). It stays green when the binding is simply missing, and then a
 * protest reaches a live scoreboard only at its next unrelated change.
 */
describe('useLiveMatch — the live channel', () => {
  it('binds the protests of the bout, as it binds its cards', () => {
    const source = readFileSync(join(__dirname, 'useLiveMatch.ts'), 'utf8');
    expect(source).toMatch(
      /table: 'match_protests',\s+filter: `match_id=eq\.\$\{matchId\}`,\s+\},\s+\(\) => scheduleRefresh\(\),/,
    );
  });
});
