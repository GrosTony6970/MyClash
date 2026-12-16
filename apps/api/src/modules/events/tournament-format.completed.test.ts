/**
 * S4, rulings 77 and 81: an ended Tournament's format is locked, and a format save may end one.
 *
 * Marie's "Pools, then bracket" Tournament ended (its bracket has a champion). She opens the Format
 * tab and changes the ending: refused, "This tournament has ended. Set it back to running first."
 * The STORED status decides: a save that also sets it running is refused too. And the other way:
 * she changes a running Tournament with its Pools over from "Pools, then bracket" to "Pools only":
 * it ends, as after a last bout.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as MatchRuleset from '../phases/match-ruleset';
import { filtersFor, writesTo } from '../../common/testing/supabase-chain';
import { assertOrgRole, harness, ON_TF_1_0_0, refusal, type Row } from './rules-write.fixtures';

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
const stored = (status: string): Row => ({
  ...ON_TF_1_0_0,
  entrant_kind: 'individual',
  status,
  format_json: BRACKET,
});

const completion = () => ({
  settleAfterBout: vi.fn().mockResolvedValue(false),
  reopenUnlessOver: vi.fn().mockResolvedValue(undefined),
});

beforeEach(() => {
  vi.clearAllMocks();
  assertOrgRole.mockResolvedValue(undefined);
});

describe('an ended Tournament: its format is locked (ruling 77)', () => {
  it('refuses a format change with 409 tournament_completed, and writes nothing', async () => {
    const h = harness(stored('completed'));

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1'),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({
      code: 'tournament_completed',
      message: 'This tournament has ended. Set it back to running first.',
    });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('refuses it even when the same save sets the Tournament running: the stored status decides', async () => {
    const h = harness(stored('completed'));

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { status: 'running', format: POOLS_ONLY } as never, 'u1'),
    );

    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'tournament_completed' });
    expect(writesTo(h.db, 'tournaments')).toEqual([]);
  });

  it('saves the same format, or no format, on an ended Tournament as before', async () => {
    const h = harness(stored('completed'));

    await h.svc.updateTournament('t1', { name: 'Sabre Open', format: BRACKET } as never, 'u1');

    expect(writesTo(h.db, 'tournaments')[0]?.row).toMatchObject({ name: 'Sabre Open' });
    expect(writesTo(h.db, 'tournaments')[0]?.row).not.toHaveProperty('format_json');
  });

  it('the race: the last bout ends the Tournament between the read and the write', async () => {
    // The write is conditioned on a status not completed; the auto-finish won, so it changed no
    // row. The save reads the status again and answers the same 409, before the NotFound.
    const h = harness(stored('running'));
    // The auto-finish lands as the save's write leaves: the row is completed when it arrives.
    const seeded = h.db.from.getMockImplementation()!;
    h.db.from.mockImplementation((table: string) => {
      const chain = seeded(table);
      const update = chain.update;
      if (table === 'tournaments') {
        chain.update = ((...args: Parameters<typeof update>) => {
          h.row['status'] = 'completed';
          return update(...args);
        }) as typeof update;
      }
      return chain;
    });

    const { status, body } = await refusal(
      h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1'),
    );

    expect(filtersFor(h.db.from, 'tournaments', 'neq')).toContainEqual(['status', 'completed']);
    expect(status).toBe(409);
    expect(body).toMatchObject({ code: 'tournament_completed' });
  });

  it('a save not changing the format carries no status condition', async () => {
    const h = harness(stored('running'));

    await h.svc.updateTournament('t1', { name: 'Sabre Open' } as never, 'u1');

    expect(filtersFor(h.db.from, 'tournaments', 'neq')).toEqual([]);
  });
});

describe('a format save may end the Tournament (ruling 81)', () => {
  it('asks the auto-finish after a save that changed the format', async () => {
    const auto = completion();
    const h = harness(stored('running'), {}, {}, { completion: auto });
    const writesWhenAsked: number[] = [];
    auto.settleAfterBout.mockImplementation(async () => {
      writesWhenAsked.push(writesTo(h.db, 'tournaments').length);
      return true;
    });

    await h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1');

    expect(auto.settleAfterBout.mock.calls).toEqual([['t1']]);
    expect(writesWhenAsked).toEqual([1]);
  });

  // The other side of the race: the auto-finish read "Pools only" and wrote its end while the
  // save wrote "Pools, then bracket". The new format's bracket is not drawn: it runs again.
  it('then a Tournament ended on the old format runs again unless the new one is over', async () => {
    const auto = completion();
    const h = harness(stored('running'), {}, {}, { completion: auto });
    const asked: string[] = [];
    auto.settleAfterBout.mockImplementation(async () => (asked.push('settle'), false));
    auto.reopenUnlessOver.mockImplementation(async () => void asked.push('reopen'));

    await h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1');

    expect(asked).toEqual(['settle', 'reopen']);
    expect(auto.reopenUnlessOver.mock.calls).toEqual([['t1']]);
  });

  it('asks nothing after a save that leaves the format alone', async () => {
    const auto = completion();
    const h = harness(stored('running'), {}, {}, { completion: auto });

    await h.svc.updateTournament('t1', { name: 'Sabre Open', format: BRACKET } as never, 'u1');

    expect(auto.settleAfterBout).not.toHaveBeenCalled();
    expect(auto.reopenUnlessOver).not.toHaveBeenCalled();
  });

  it('a failed ask is logged and never fails the save', async () => {
    const auto = completion();
    auto.settleAfterBout.mockRejectedValue(new Error('db down'));
    const h = harness(stored('running'), {}, {}, { completion: auto });

    await expect(
      h.svc.updateTournament('t1', { format: POOLS_ONLY } as never, 'u1'),
    ).resolves.toMatchObject({ id: 't1' });
  });
});
