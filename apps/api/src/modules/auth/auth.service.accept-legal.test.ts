import { LEGAL_POLICIES } from '@myclash/types';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { LegalAcceptanceService } from '../privacy/legal-acceptance.service';
import { AuthService } from './auth.service';

/**
 * The door of the terms banner and of Settings. Here the acceptance is the whole request, so one the
 * database refused is a refused request; beside a signup the same failure is only logged.
 */
const insert = vi.fn();
const read = { select: () => read, eq: () => read, order: async () => ({ data: [], error: null }) };
const supabase = {
  getAuthUser: vi.fn().mockResolvedValue({ id: 'user-lea', email: 'lea@example.test' }),
  service: { from: () => ({ ...read, insert }) },
};
const config = { getOrThrow: () => 'http://auth.test', get: (_key: string, or?: string) => or };
const service = new AuthService(
  supabase as never,
  {} as never,
  config as never,
  {} as never,
  new LegalAcceptanceService(supabase as never),
  {} as never,
);
const accept = () =>
  service.acceptLegal({ headers: { authorization: 'Bearer access' }, ip: '203.0.113.4' } as never, {
    terms: LEGAL_POLICIES.terms.version,
    privacy: LEGAL_POLICIES.privacy.version,
  });

beforeEach(() => insert.mockReset());

describe('POST /me/legal', () => {
  it('records the acceptance of the signed-in account', async () => {
    insert.mockResolvedValue({ error: null });
    await accept();
    expect(insert.mock.calls[0]![0]).toEqual([
      expect.objectContaining({ user_id: 'user-lea', document_kind: 'terms' }),
      expect.objectContaining({ user_id: 'user-lea', document_kind: 'privacy' }),
    ]);
  });

  it('is refused when the database did not take it', async () => {
    quietFailedCalls();
    insert.mockResolvedValue({ error: { message: 'boom' } });
    await expect(accept()).rejects.toBeInstanceOf(OwnWordsError);
  });
});
