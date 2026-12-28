/**
 * A public page about a Club, a League or an organiser said "not found" while the API was down, and a list
 * that did not load said "there is none" (review of 2026-12-25).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiRequest = vi.hoisted(() => vi.fn());
const readFailed = vi.hoisted(() => vi.fn());
vi.mock('@myclash/api-client', () => ({ apiRequest }));
vi.mock('./api-url', () => ({ getServerApiUrl: () => 'http://api' }));
vi.mock('./page-reads', () => ({ readFailed }));

import { readOrNone, readPart } from './public-read';

const FAILURES = [
  ['a server error', { ok: false, kind: 'http', status: 500 }],
  ['a dead network', { ok: false, kind: 'network' }],
  ['a refusal', { ok: false, kind: 'unauthenticated', status: 403 }],
] as const;

beforeEach(() => vi.clearAllMocks());

describe('what a page is about', () => {
  it('is what the API answers, always read afresh', async () => {
    apiRequest.mockResolvedValue({ ok: true, data: { name: 'Lyon AMHE' } });
    await expect(readOrNone('/api/v1/clubs/lyon')).resolves.toEqual({ name: 'Lyon AMHE' });
    expect(apiRequest).toHaveBeenCalledWith('http://api', '/api/v1/clubs/lyon', {
      cache: 'no-store',
    });
  });

  it.each([404, 410])('is nothing when the API answers %i', async (status) => {
    apiRequest.mockResolvedValue({ ok: false, kind: 'http', status });
    await expect(readOrNone('/x')).resolves.toBeNull();
  });

  it.each(FAILURES)('is an error for %s, never "not found"', async (_what, failure) => {
    apiRequest.mockResolvedValue(failure);
    await expect(readOrNone('/x')).rejects.toThrow('The read of /x failed');
  });
});

describe('a part of a page', () => {
  it.each(FAILURES)('marks the page for %s, and is left out', async (_what, failure) => {
    apiRequest.mockResolvedValue(failure);
    await expect(readPart('/x')).resolves.toBeNull();
    expect(readFailed).toHaveBeenCalledTimes(1);
  });

  it('marks nothing when there is none', async () => {
    apiRequest.mockResolvedValue({ ok: false, kind: 'http', status: 404 });
    await expect(readPart('/x')).resolves.toBeNull();
    expect(readFailed).not.toHaveBeenCalled();
  });
});
