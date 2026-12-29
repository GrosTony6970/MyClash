import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest';
import { offlineResponse } from '../offline/failure-kind';
import { readBout } from './bout-read';

const ROW = { id: 'bout-1', status: 'scheduled' };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

/** Answers the bout's row, its summary and a live staff session; writes down what was asked. */
function answering(row: () => Response) {
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    asked.push(url);
    if (url.endsWith('/staff-auth/me')) return json({ type: 'staff' });
    return url.endsWith('/summary') ? json({ roundCode: 'P1-M3' }) : row();
  }) as typeof fetch;
  return { asked, fetchFn };
}

/** What `/me` answers when a 404 asks it to renew the login. */
const me = vi.fn<(url: string) => Promise<Response>>();
beforeEach(() => {
  me.mockReset();
  vi.stubGlobal('fetch', me);
});
afterEach(() => vi.unstubAllGlobals());

/**
 * Paul scores the bouts of a draft Event from the organiser site. His login lasts an hour. After it,
 * the next bout answered 404, as to a stranger, and the pad said "no connection" until he loaded the
 * page again: this public read never answers the 401 that renews a login.
 */
describe('a 404 to an organiser whose login ran out', () => {
  it('renews the login once, and opens the bout', async () => {
    me.mockImplementation(async () => json({ type: 'claimed' }));
    const { asked, fetchFn } = answering(() =>
      me.mock.calls.length === 0 ? json({ detail: 'Not found' }, 404) : json(ROW),
    );

    const read = await readBout('https://api.test', 'bout-1', fetchFn);

    expect(read).toMatchObject({ kind: 'bout', labelled: true });
    expect(me.mock.calls.map(([url]) => url)).toEqual(['https://api.test/api/v1/me']);
    expect(asked).toHaveLength(4);
  });

  it('asks once more and no more when the bout is still unknown', async () => {
    me.mockImplementation(async () => json({ type: 'claimed' }));
    const { asked, fetchFn } = answering(() => json({ detail: 'Not found' }, 404));

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'gone' });
    expect(asked.filter((url) => url.endsWith('/matches/bout-1'))).toHaveLength(2);
    expect(me).toHaveBeenCalledTimes(1);
  });

  it('does not ask again with no login to renew: a PIN tablet', async () => {
    me.mockImplementation(async () => json({ type: 'anonymous' }));
    const { asked, fetchFn } = answering(() => json({ detail: 'Not found' }, 404));

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'gone' });
    expect(asked.filter((url) => url.endsWith('/matches/bout-1'))).toHaveLength(1);
  });

  it('says "unreachable" when the network goes while the login is renewed', async () => {
    me.mockImplementation(() => Promise.reject(new TypeError('Failed to fetch')));
    const { fetchFn } = answering(() =>
      me.mock.calls.length === 0 ? json({ detail: 'Not found' }, 404) : offlineResponse(),
    );

    expect(await readBout('https://api.test', 'bout-1', fetchFn)).toEqual({ kind: 'unreachable' });
  });
});
