import { beforeEach, describe, expect, it, vi } from 'vitest';
import { apiRequest } from '@myclash/api-client';
import type * as ApiClient from '@myclash/api-client';
import { createTranslator, getMessages } from '@myclash/i18n';
import { closeEventQuestion } from './close-event';

vi.mock('@/lib/api-url', () => ({ getPublicApiUrl: () => 'http://api.test' }));
vi.mock('@myclash/api-client', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClient>()),
  apiRequest: vi.fn(),
}));
const t = createTranslator(getMessages('en'));
const answers = (answer: unknown) => vi.mocked(apiRequest).mockResolvedValue(answer as never);
const asked = async () => String((await closeEventQuestion('ev1', 'Open', t)).description);

beforeEach(() => void vi.mocked(apiRequest).mockReset());

/** UX U10: closing an Event says what it leaves open. */
describe('closeEventQuestion', () => {
  it('counts the bouts and the disqualifications still open, now', async () => {
    answers({
      ok: true,
      data: { openBouts: 3, checks: [{ key: 'penaltyReviews', values: { count: 1 } }] },
    });
    const text = await asked();
    expect(text).toContain('3 bout(s) have no result yet.');
    expect(text).toContain('1 disqualification(s) wait');
    expect(text).toContain('corrections stop here');
    expect(vi.mocked(apiRequest).mock.calls[0]![1]).toBe('/api/v1/events/ev1/readiness');
  });

  it('says that every bout has a result, only when it could count them', async () => {
    answers({ ok: true, data: { openBouts: 0, checks: [] } });
    expect(await asked()).toContain('Every bout has a result.');
    answers({ ok: false, kind: 'network' });
    const text = await asked();
    expect(text).toContain('could not count');
    expect(text).not.toContain('Every bout has a result.');
  });
});
