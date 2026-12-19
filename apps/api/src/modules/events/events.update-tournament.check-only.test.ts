/**
 * Review M2 (slice S5): the settings save asked with `checkOnly`. Claude's settings draft asks the
 * save itself before it drafts and before Apply's claim: every check up to the write, and nothing
 * written, no follow-up run. What the save refuses, the check refuses the same way.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { restampUnstartedMatches } from '../phases/match-ruleset';
import { writesTo } from '../../common/testing/supabase-chain';
import {
  assertOrgRole,
  expectedOf,
  harness,
  ON_TF_1_0_0,
  refusal,
  type Row,
} from './rules-write.fixtures';

vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));

const BRACKET = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: null,
  bracketSize: null,
};
const POOLS_ONLY = { ...BRACKET, ending: 'none' };
const stored = (status: string, over: Row = {}): Row => ({
  ...ON_TF_1_0_0,
  entrant_kind: 'individual',
  status,
  format_json: BRACKET,
  ...over,
});

const completion = () => ({
  settleAfterBout: vi.fn().mockResolvedValue(false),
  reopenUnlessOver: vi.fn().mockResolvedValue(undefined),
});

/** Name, cap and format: a save that writes, and runs the format's follow-up. */
const SAVE = { name: 'Longsword Open Feder', maxParticipants: 64, format: POOLS_ONLY } as never;

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('the settings save with checkOnly', () => {
  it('writes nothing and runs no follow-up, where the same save writes and settles', async () => {
    const ended = completion();
    const checked = harness(stored('running'), {}, {}, { completion: ended });

    const answer = await checked.svc.updateTournament('t1', SAVE, 'u1', { checkOnly: true });

    expect(answer).toBeNull();
    expect(writesTo(checked.db, 'tournaments')).toEqual([]);
    expect(ended.settleAfterBout).not.toHaveBeenCalled();
    expect(restampUnstartedMatches).not.toHaveBeenCalled();
    // The admin bar is asked all the same.
    expect(assertOrgRole).toHaveBeenCalledWith(expect.anything(), 'u1', 'admin');

    const saved = harness(stored('running'), {}, {}, { completion: completion() });
    await saved.svc.updateTournament('t1', SAVE, 'u1');
    expect(writesTo(saved.db, 'tournaments')[0]?.row).toMatchObject({
      name: 'Longsword Open Feder',
      max_participants: 64,
      format_json: POOLS_ONLY,
    });
  });

  it('writes no audited save either: its checks run, its record and its write do not', async () => {
    const running = stored('running');
    const audit = {
      justification: 'The referees asked for a lower cap.',
      confirm: String(running['name']),
      expected: expectedOf(running),
    };
    const capped = { rulesetConfig: { matchFormat: { pointCap: 9 } }, audit } as never;
    const h = harness(running);

    expect(await h.svc.updateTournament('t1', capped, 'u1', { checkOnly: true })).toBeNull();
    expect(h.db.rpc).not.toHaveBeenCalled();
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('refuses an ended Tournament’s format as the save does: 409 tournament_completed', async () => {
    const h = harness(stored('completed'));

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1', { checkOnly: true }),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'tournament_completed' });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('refuses what the kind refuses as the save does: a waiting list on a team', async () => {
    const h = harness(stored('draft', { entrant_kind: 'team' }));

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { maxWaitlist: 10 } as never, 'u1', { checkOnly: true }),
    );

    expect(status).toBe(400);
    expect(body).toMatchObject({ code: 'entrant_kind_field', field: 'maxWaitlist' });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });
});
