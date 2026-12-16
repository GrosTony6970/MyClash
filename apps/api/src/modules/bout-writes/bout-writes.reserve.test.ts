/**
 * A reserve takes a seat of a pool round through the one caller of the Pool writers (S2 part 2,
 * Task 13). Ben withdrew before the draw of round 2 and his bout v Ann was forfeited by MyClash.
 * Cleo takes Ann's seat: her new bout v Ben is to be fought until the follow after the write
 * forfeits it for Ben, so Cleo has the win (Review Focus 3). A refused Replace follows nothing.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { BoutWritesService } from './bout-writes.service';

const DTO = { reserveId: 'cleo' };

function world(replaceSeat: () => Promise<unknown>) {
  const db = mockSupabase({
    pools: {
      rows: [
        {
          id: 'pool-5',
          phases: { tournament_id: 't-1', tournaments: { entrant_kind: 'individual' } },
        },
      ],
    },
  });
  const follow = { followOutTeams: vi.fn(), followOutFighters: vi.fn(async () => undefined) };
  const reserves = { replaceSeat: vi.fn(replaceSeat) };
  const boutWrites = new BoutWritesService(
    db as never,
    {} as never,
    {} as never,
    follow as never,
    follow as never,
    {} as never,
    {} as never,
    reserves as never,
  );
  return { boutWrites, follow, reserves };
}

describe('a reserve into a seat of round 2, then the follow of those who are out', () => {
  it("gives the seat, then follows the Tournament's out Fighters: Ben forfeits again", async () => {
    const written = { poolId: 'pool-5', round: 2, entrantId: 'ann', reserveId: 'cleo' };
    const { boutWrites, follow, reserves } = world(async () => written);

    expect(await boutWrites.replaceSeat('pool-5', 'ann', DTO, 'u-1')).toEqual({
      ...written,
      outFollowFailed: false,
    });
    expect(reserves.replaceSeat.mock.calls).toEqual([['pool-5', 'ann', DTO, 'u-1']]);
    expect(follow.followOutFighters.mock.calls).toEqual([['t-1', { userId: 'u-1' }]]);
    expect(follow.followOutTeams).not.toHaveBeenCalled();
  });

  // S2 part 3, decision 59: Cleo moves up from the Lower Pool 6, Eve takes her seat there. The
  // follow is the Tournament's, so an out opponent in Pool 6 forfeits Eve's new bout too.
  it('a move-up hands the Lower Fighter on, and follows the whole Tournament', async () => {
    const moveUp = { reserveId: 'eve', upId: 'cleo' };
    const { boutWrites, follow, reserves } = world(async () => ({ poolId: 'pool-5', ...moveUp }));

    await boutWrites.replaceSeat('pool-5', 'ann', moveUp, 'u-1');

    expect(reserves.replaceSeat.mock.calls).toEqual([['pool-5', 'ann', moveUp, 'u-1']]);
    expect(follow.followOutFighters.mock.calls).toEqual([['t-1', { userId: 'u-1' }]]);
  });

  it('a Replace refused follows nothing', async () => {
    const refused = new ConflictException({ code: 'seat_started', message: 'started' });
    const { boutWrites, follow } = world(async () => {
      throw refused;
    });

    await expect(boutWrites.replaceSeat('pool-5', 'ann', DTO, 'u-1')).rejects.toBe(refused);
    expect(follow.followOutFighters).not.toHaveBeenCalled();
  });
});
