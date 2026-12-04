import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchParticipantsCounts } from './public-event-data';

vi.mock('../../../../../src/lib/login-cookie', () => ({ requestLoginHeader: async () => ({}) }));

/**
 * The Event home's count (slice 4 plan, ruling 1246). A pin of a rule that already holds, not a
 * new branch: a person counts as registered when one of her entries is `active`. The API gives a
 * team member's seat an `active` entry (`participant-team-seats.ts`; its own test deep-equals the
 * entry), so Chloé, who fights only in the Team Open, counts as registered, never as waiting.
 */

afterEach(() => vi.unstubAllGlobals());

const answer = (rows: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => rows })),
  );

describe('fetchParticipantsCounts', () => {
  it('counts a team seat as a participant, never as waiting', async () => {
    answer([
      {
        personId: 'p-chloe',
        tournaments: [{ registrationState: 'active', team: { name: 'Lyon', slug: 'lyon' } }],
      },
      { personId: 'p-wait', tournaments: [{ registrationState: 'waitlist', team: null }] },
    ]);
    expect(await fetchParticipantsCounts('fal', 'http://api.test')).toEqual({
      active: 1,
      waitlist: 1,
    });
  });
});
