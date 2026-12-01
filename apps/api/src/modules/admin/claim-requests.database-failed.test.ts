/**
 * A platform admin approves or rejects a claim to a profile. A database blip on the claim's own
 * writes answered a 503 "unavailable", which reads as "offline" to a client and carried the
 * database's text. It is a fault (a 500 in our words), and a refusal is the 400
 * database_refused. The pending-claims screen (web-admin) words any 5xx with its own sentence.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { captureApiException } from '../../common/observability/sentry';
import {
  mockSupabase,
  selectsFor,
  writesTo,
  type ChainResult,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { ClaimRequestsService } from './claim-requests.service';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

const REQUEST = {
  user_id: 'user-1',
  global_person_id: 'global-1',
  status: 'pending',
  global_persons: {},
};
const FAULT: ChainResult = { data: null, error: { message: 'fetch failed' } };

function service(byTable: Record<string, TableSeed>) {
  const db = mockSupabase(byTable);
  const getUserById = vi.fn().mockResolvedValue({
    data: { user: { email: 'req@example.com' } },
    error: null,
  });
  const sendNotification = vi.fn().mockResolvedValue(undefined);
  const claims = new ClaimRequestsService(
    { service: { from: db.from, auth: { admin: { getUserById } } } } as never,
    { sendNotification } as never,
    { get: (_key: string, fallback?: string) => fallback } as never,
  );
  return { db, claims, sendNotification };
}

beforeEach(() => {
  vi.clearAllMocks();
  quietFailedCalls();
});

const NOTHING: ChainResult = { data: null, error: null };
const PENDING: TableSeed = { data: REQUEST, error: null };

// The first press claimed the profile, then its mark of the request failed. The second finds it hers.
describe('a second press on a claim the first one half approved', () => {
  it('approves it and tells her, never "already claimed"', async () => {
    const { db, claims, sendNotification } = service({
      global_person_claim_requests: PENDING,
      global_persons: {
        rows: [{ id: 'global-1', email: 'req@example.com', claimed_by_user_id: 'user-1' }],
      },
      persons: { rows: [] },
    });

    await claims.approve('req-1', 'admin-1');

    const [decided] = writesTo(db, 'global_person_claim_requests');
    expect(decided?.row).toMatchObject({ status: 'approved', decision_reason: null });
    expect(sendNotification).toHaveBeenCalledOnce();
    expect(selectsFor(db.from, 'global_persons')).toEqual(['id, email', 'id, email']);
  });

  it('still rejects a profile somebody else holds', async () => {
    const { db, claims, sendNotification } = service({
      global_person_claim_requests: PENDING,
      global_persons: {
        rows: [{ id: 'global-1', email: null, claimed_by_user_id: 'somebody-else' }],
      },
    });

    await expect(claims.approve('req-1', 'admin-1')).rejects.toThrow('Profile is already claimed');

    const [decided] = writesTo(db, 'global_person_claim_requests');
    expect(decided?.row).toMatchObject({ status: 'rejected', decision_reason: 'already_claimed' });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('is a fault when the holder cannot be read, and the request stays pending', async () => {
    const { db, claims } = service({
      global_person_claim_requests: PENDING,
      global_persons: [NOTHING, FAULT],
    });

    await expect(claims.approve('req-1', 'admin-1')).rejects.toThrow(
      'the read of global_persons: no code',
    );
    expect(writesTo(db, 'global_person_claim_requests')).toEqual([]);
  });
});

describe('an approval whose address is not filled in', () => {
  const approve = async (filled: ChainResult) => {
    const claimed: ChainResult = { data: { id: 'global-1', email: null }, error: null };
    const { db, claims } = service({
      global_person_claim_requests: PENDING,
      global_persons: [claimed, filled],
      persons: { rows: [] },
    });
    await claims.approve('req-1', 'admin-1');
    return writesTo(db, 'global_person_claim_requests')[0]?.row;
  };

  it('stands, and the fault is reported', async () => {
    expect(await approve(FAULT)).toMatchObject({ status: 'approved' });
    const [reported, context] = vi.mocked(captureApiException).mock.calls[0]!;
    expect((reported as Error).message).toBe('the write of global_persons: no code');
    expect(context).toEqual({ door: 'admin/claim-requests' });
  });

  it('stands, and an address another profile holds is no fault', async () => {
    const taken: ChainResult = { data: null, error: { message: 'x', code: '23505' } };
    expect(await approve(taken)).toMatchObject({ status: 'approved' });
    expect(captureApiException).not.toHaveBeenCalled();
  });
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
