/**
 * The checks of a pool round through the one door of its writes (slice S7, ruling 1062): the owner's
 * answer or its refusal as it is, and no out entrant followed, since nothing was written.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { BoutWritesService } from './bout-writes.service';

function world(check: () => Promise<unknown>) {
  const db = mockSupabase({});
  const follow = { followOutTeams: vi.fn(), followOutFighters: vi.fn() };
  const rounds = { checkPrepare: vi.fn(check) };
  const draws = { checkDraw: vi.fn(check) };
  const boutWrites = new BoutWritesService(
    db as never,
    {} as never,
    {} as never,
    follow as never,
    follow as never,
    rounds as never,
    draws as never,
    {} as never,
  );
  const expectNothingFollowed = () => {
    expect(follow.followOutFighters).not.toHaveBeenCalled();
    expect(follow.followOutTeams).not.toHaveBeenCalled();
    expect(db.from).not.toHaveBeenCalled();
  };
  return { boutWrites, rounds, draws, expectNothingFollowed };
}

describe('the check of a preparation', () => {
  it("hands the request on and answers the owner's words", async () => {
    const answer = { fighters: 24 };
    const { boutWrites, rounds, expectNothingFollowed } = world(async () => answer);
    expect(await boutWrites.checkPrepareRound('t-1', 2, { poolCount: 4 })).toBe(answer);
    expect(rounds.checkPrepare.mock.calls).toEqual([['t-1', 2, { poolCount: 4 }]]);
    expectNothingFollowed();
  });

  it('passes a refusal on', async () => {
    const refused = new ConflictException({ code: 'round_already_drawn' });
    const { boutWrites } = world(async () => {
      throw refused;
    });
    await expect(boutWrites.checkPrepareRound('t-1', 2, {})).rejects.toBe(refused);
  });
});

describe('the check of a draw', () => {
  const ASK = { how: 'balanced' as const, keepMetApart: true, keepClubsApart: true };

  it("hands the request and the person on, and answers the owner's words", async () => {
    const answer = { upper: [] };
    const { boutWrites, draws, expectNothingFollowed } = world(async () => answer);
    expect(await boutWrites.checkDrawRound('t-1', 2, ASK, 'u-1')).toBe(answer);
    expect(draws.checkDraw.mock.calls).toEqual([['t-1', 2, ASK, 'u-1']]);
    expectNothingFollowed();
  });

  it('passes a refusal on', async () => {
    const refused = new ConflictException({ code: 'round_not_over' });
    const { boutWrites, expectNothingFollowed } = world(async () => {
      throw refused;
    });
    await expect(boutWrites.checkDrawRound('t-1', 2, ASK, 'u-1')).rejects.toBe(refused);
    expectNothingFollowed();
  });
});
