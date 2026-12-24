import { Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pause } from '../../common/pause';
import { callUntilAnswered } from './call-until-answered';

vi.mock('../../common/pause', () => ({ pause: vi.fn(async () => undefined) }));

/**
 * A write whose answer is lost is sent again (ruling 1088). The forms of "no answer" are the ones seen with
 * PostgREST in front of a database and the connection cut on each side: the most surprising is an HTTP 400
 * with an empty code, when the database's connection drops at the commit, and the write stands.
 */
const DONE = { data: { answer: 'done' }, error: null, status: 200 };
const failed = (code: string | undefined, status: number) => ({
  data: null,
  error: {
    message: 'words that may hold a value: lea@example.com',
    ...(code !== undefined && { code }),
  },
  status,
});
const NOTHING = { data: null, error: null, status: 200 };

/** `answers` in order; how many calls were sent. */
function calls(...answers: Array<ReturnType<typeof failed> | typeof DONE | typeof NOTHING>) {
  const send = vi.fn(async () => answers.shift()!);
  return { send, run: () => callUntilAnswered('generate_bracket', send) };
}

let logged: string[];
beforeEach(() => {
  vi.mocked(pause).mockClear();
  logged = [];
  vi.spyOn(Logger.prototype, 'warn').mockImplementation((line: unknown) => {
    logged.push(String(line));
  });
});

describe('callUntilAnswered', () => {
  it.each([
    ['the connection of the database cut at the commit', failed('', 400)],
    ['the fetch failed', failed('', 0)],
    ["a proxy's page in place of an answer", failed(undefined, 502)],
    ['connection_failure', failed('08006', 503)],
    ['admin_shutdown', failed('57P01', 500)],
    ['cannot_connect_now', failed('57P03', 503)],
    ['PostgREST has no database', failed('PGRST000', 503)],
    ['PostgREST lost its database', failed('PGRST001', 503)],
    ['PostgREST loads its schema', failed('PGRST002', 503)],
    ['no free connection in time', failed('PGRST003', 504)],
    ['an answer with nothing in it', NOTHING],
  ])('%s: sent again, and the second answer is the answer', async (_what, lost) => {
    const { send, run } = calls(lost, DONE);

    expect(await run()).toBe(DONE);

    expect(send).toHaveBeenCalledTimes(2);
    expect(vi.mocked(pause).mock.calls).toEqual([[1_000]]);
  });

  it.each([
    ['done', DONE],
    ['a refusal of the function', { data: { answer: 'stale' }, error: null, status: 200 }],
    ['a statement ended by its time limit', failed('57014', 500)],
    ['a deadlock', failed('40P01', 500)],
    ['a unique key', failed('23505', 409)],
    ['a check', failed('23514', 400)],
    ['a value the column cannot take', failed('22P02', 400)],
    ['the function raises', failed('P0004', 500)],
    ['no such function', failed('PGRST202', 404)],
  ])('%s: an answer, so one call only', async (_what, answer) => {
    const { send, run } = calls(answer as typeof DONE);

    expect(await run()).toBe(answer);

    expect(send).toHaveBeenCalledTimes(1);
    expect(pause).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });

  it('five tries at most, after 1, 3, 6 and 8 seconds, each logged without the words of the database', async () => {
    const last = failed('', 400);
    const { send, run } = calls(
      failed('08006', 503),
      failed('PGRST001', 503),
      failed('57P01', 500),
      failed('PGRST002', 503),
      last,
    );

    expect(await run()).toBe(last);

    expect(send).toHaveBeenCalledTimes(5);
    expect(vi.mocked(pause).mock.calls).toEqual([[1_000], [3_000], [6_000], [8_000]]);
    expect(logged).toEqual([
      'The call of generate_bracket got no answer (connection_failure (08006)), try 1 of 5: sent again in 1000 ms',
      'The call of generate_bracket got no answer (postgrest_connection_error (PGRST001)), try 2 of 5: sent again in 3000 ms',
      'The call of generate_bracket got no answer (admin_shutdown (57P01)), try 3 of 5: sent again in 6000 ms',
      'The call of generate_bracket got no answer (postgrest_connection_error (PGRST002)), try 4 of 5: sent again in 8000 ms',
      'The call of generate_bracket got no answer (no code), try 5 of 5',
    ]);
  });
});
