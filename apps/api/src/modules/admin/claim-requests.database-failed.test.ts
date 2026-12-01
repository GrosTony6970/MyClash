/**
 * A platform admin approves or rejects a claim to a profile. A database blip on the claim's own
 * writes answered a 503 "unavailable", which reads as "offline" to a client and carried the
 * database's text. It is a fault (a 500 in our words), and a refusal is the 400
 * database_refused. The pending-claims screen (web-admin) words any 5xx with its own sentence.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { mockSupabase, writesTo, type ChainResult } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { ClaimRequestsService } from './claim-requests.service';

const REQUEST = {
  user_id: 'user-1',
  global_person_id: 'global-1',
  status: 'pending',
  global_persons: {},
};
const FAULT: ChainResult = { data: null, error: { message: 'fetch failed' } };

function service(byTable: Record<string, ChainResult | ChainResult[]>) {
  const db = mockSupabase(byTable);
  const getUserById = vi.fn().mockResolvedValue({
    data: { user: { email: 'req@example.com' } },
    error: null,
  });
  const claims = new ClaimRequestsService(
    { service: { from: db.from, auth: { admin: { getUserById } } } } as never,
    { sendNotification: vi.fn() } as never,
    { get: (_key: string, fallback?: string) => fallback } as never,
  );
  return { db, claims };
}

beforeEach(() => {
  quietFailedCalls();
});

describe('a claim decision that meets a database failure', () => {
  it('a failed claim of the profile is a fault, and the request stays pending', async () => {
    const { db, claims } = service({
      global_person_claim_requests: { data: REQUEST, error: null },
      global_persons: FAULT,
    });
    const answer = claims.approve('req-1', 'admin-1');
    await expect(answer).rejects.toBeInstanceOf(OwnWordsError);
    await expect(answer).rejects.toThrow('the write of global_persons: no code');
    expect(writesTo(db, 'global_person_claim_requests')).toEqual([]);
  });

  it('a refused claim of the profile is the 400 database_refused', async () => {
    const { claims } = service({
      global_person_claim_requests: { data: REQUEST, error: null },
      global_persons: { data: null, error: { message: 'x', code: '23505' } },
    });
    await expect(claims.approve('req-1', 'admin-1')).rejects.toMatchObject({
      status: 400,
      response: { code: 'database_refused', message: 'The database refused this request.' },
    });
  });

  it('a failed mark of the decision is a fault', async () => {
    const { claims } = service({
      global_person_claim_requests: [{ data: REQUEST, error: null }, FAULT],
    });
    const answer = claims.reject('req-1', 'admin-1', 'Not this fencer');
    await expect(answer).rejects.toBeInstanceOf(OwnWordsError);
    await expect(answer).rejects.toThrow('the write of global_person_claim_requests: no code');
  });
});
