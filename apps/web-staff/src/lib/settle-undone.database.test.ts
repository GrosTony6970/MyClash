import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';

import { db } from '../offline/db';
import { settleUndone } from './settle-undone';

/**
 * An undo the tablet wrote down, and a database that fails the server (ruling 1148).
 *
 * A fault of the database was a 400 with a code, so the pad read it as a verdict: the undo was
 * forgotten and the hit came back. It is a 500 now, on the reads and on the void: the undo is kept
 * and asked again. A refusal of the database (`database_refused`) is still a verdict.
 */
const API_URL = 'http://localhost:4000';

beforeEach(async () => {
  await db.undone.clear();
  await db.undoNotices.clear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await db.undone.put({ clientUuid: 'uuid-5', matchId: 'm1', undoneAt: Date.now() });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const problem = (status: number, code: string, detail: string) =>
  new Response(JSON.stringify({ status, code, detail, message: detail }), {
    status,
    headers: { 'content-type': 'application/problem+json' },
  });
/** What the API's filter answers for every fault: scrubbed. */
const FAULT = () => problem(500, 'INTERNAL_SERVER_ERROR', 'Internal server error');
const REFUSED = () => problem(400, DATABASE_REFUSED_CODE, 'The database refused this request.');

const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
const HIT = {
  id: 'ex-5',
  client_uuid: 'uuid-5',
  voided: false,
  sequence: 1,
  occurred_at: '2026-10-06T10:01:00.000Z',
};
const PASSES: Record<string, () => Response> = {
  'GET /matches/m1/penalty-ruleset': () => json({}),
  'GET /matches/m1/exchanges': () => json([HIT]),
  'GET /matches/m1/penalties': () => json([]),
  'GET /matches/m1/score-corrections': () => json([]),
  'GET /matches/m1/protests': () => json([]),
  'GET /matches/m1': () => json({ status: 'running' }),
  'PATCH /exchanges/ex-5/void': () => json({ voided: true }),
};

/** A server that holds the entry in its `list`, with `answer` at one of its doors. */
function server(door: string, answer: () => Response, list = 'exchanges') {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string }) => {
      const call = `${init?.method ?? 'GET'} ${url.replace(`${API_URL}/api/v1`, '')}`;
      asked.push(call);
      if (call === door) return answer();
      const read = /^GET \/matches\/m1\/(exchanges|penalties|score-corrections|protests)$/.exec(
        call,
      )?.[1];
      return read ? json(read === list ? [HIT] : []) : PASSES[call]!();
    }),
  );
  return asked;
}

const stillWritten = async () => (await db.undone.toArray()).map((entry) => entry.clientUuid);
const noticed = async () => (await db.undoNotices.toArray()).map(({ why }) => why);

describe('a database fault while an undo is settled', () => {
  it.each(Object.keys(PASSES))('a 500 at %s keeps the undo, and says nothing', async (door) => {
    const asked = server(door, FAULT);

    expect(await settleUndone(API_URL)).toEqual(new Map([['uuid-5', 'kept']]));

    expect(asked).toContain(door);
    expect(await stillWritten()).toEqual(['uuid-5']);
    expect(await noticed()).toEqual([]);
  });

  it('the kept undo is carried out at the next run', async () => {
    server('PATCH /exchanges/ex-5/void', FAULT);
    await settleUndone(API_URL);
    server('none', FAULT);

    expect(await settleUndone(API_URL)).toEqual(new Map([['uuid-5', 'voided']]));
    expect(await stillWritten()).toEqual([]);
  });
});

describe('a database refusal while an undo is settled', () => {
  it.each([
    ['PATCH /exchanges/ex-5/void', 'exchanges'],
    ['PATCH /match-penalties/ex-5/void', 'penalties'],
    ['PATCH /match-score-corrections/ex-5/void', 'score-corrections'],
    ['PATCH /match-protests/ex-5/void', 'protests'],
  ])(
    'at %s is a verdict: forgotten, and written down for the bout’s screen',
    async (door, list) => {
      const asked = server(door, REFUSED, list);

      const settled = await settleUndone(API_URL);

      expect(asked.at(-1)).toBe(door);
      expect(settled.get('uuid-5')).toMatchObject({
        refused: { status: 400, code: DATABASE_REFUSED_CODE },
        matchId: 'm1',
      });
      expect(await stillWritten()).toEqual([]);
      expect(await noticed()).toEqual(['refused']);
    },
  );
});
