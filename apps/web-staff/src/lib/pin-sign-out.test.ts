// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oweSignOut, owedSignOut, settleSignOut } from '@myclash/api-client';
import { offlineResponse } from '../offline/failure-kind';
import { signPinOut } from './pin-sign-out';

/** Anna taps "Log out" of her PIN session. Only the server's answer takes the session out of the tablet. */
const isOwed = () => owedSignOut(['staff']) !== null;
const fetched = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();

beforeEach(() => {
  fetched.mockReset();
  vi.stubGlobal('fetch', fetched);
});
afterEach(() => {
  settleSignOut();
  settleSignOut('staff');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('the "Log out" of a PIN session', () => {
  it('is noted before the server answers, and settled when it has', async () => {
    let answer: (res: Response) => void = () => undefined;
    fetched.mockImplementation(() => new Promise((done) => (answer = done)));
    const leaving = signPinOut('');
    expect(isOwed(), 'the tablet may be closed now').toBe(true);
    answer(Response.json({ ok: true }));
    await leaving;
    expect(isOwed()).toBe(false);
    expect(fetched.mock.calls[0]![0]).toBe('/api/v1/staff-auth/logout');
    expect(fetched.mock.calls[0]![1]).toMatchObject({ method: 'POST', credentials: 'include' });
  });

  it.each<[string, () => Promise<Response>]>([
    ['the worker says there is no network', async () => offlineResponse()],
    ['the request throws', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server fails', async () => new Response('{}', { status: 500 })],
  ])('stays owed when %s, and lets the tablet go on', async (_what, reply) => {
    fetched.mockImplementation(reply);
    await signPinOut('');
    expect(isOwed()).toBe(true);
  });

  it('gives the request 5 seconds: heard later, it could end the next person`s session', async () => {
    const limits = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort());
    fetched.mockImplementation((_url, init) => Promise.reject(init.signal!.reason));
    await signPinOut('');
    expect(limits.mock.calls).toEqual([[5_000]]);
    expect(isOwed()).toBe(true);
  });

  it('is still sent by a browser that has no such limit', async () => {
    vi.stubGlobal('AbortSignal', class {});
    fetched.mockImplementation(async () => Response.json({ ok: true }));
    await signPinOut('');
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(isOwed()).toBe(false);
  });

  it('leaves an account`s own note alone', async () => {
    oweSignOut('', { login: 'account', at: 1 });
    fetched.mockImplementation(async () => Response.json({ ok: true }));
    await signPinOut('');
    expect(owedSignOut()).toEqual({ login: 'account', at: 1 });
  });
});
