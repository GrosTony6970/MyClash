import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  scopedTo,
  supabaseChain,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { FrozenResultsGuard } from '../matches/frozen-results.guard';
import { MatchForfeitsService } from '../matches/match-forfeits.service';
import { PenaltiesService } from './penalties.service';
import {
  BEFORE_THE_CARD,
  FORFEIT,
  SCORER,
  setup,
  type Seed,
} from './penalties.void-black-card.fixtures';

/**
 * A take-back voids the forfeit before it puts the bout back (G2.1). When the put-back fails, the
 * void is cleared before the error goes on: the bout still holds the record's result, so the next
 * try of either door must find the record live and run the whole take-back again. The organiser's
 * button, and the pad's resend of a black card's undo (it sends again on a 5xx, and looks for a
 * live forfeit: over none it would void the card alone and leave the bout ended by it).
 *
 * The double applies no write: the second try is seeded with the record as the first left it.
 */

const ORGANISER = 'a0000000-0000-4000-8000-000000000009';

/** Both doors over the seeded bout, the forfeit door with the bracket's clear as a spy. */
function doors(seed: Seed = {}) {
  const { db, scoring, status } = setup(seed);
  // How many writes stood when each clear of the fed slots ran.
  const clearedAfter: number[] = [];
  const bracketAdvance = {
    clearDownstreamOf: vi.fn(async (_matchId: string) => {
      clearedAfter.push(db.writes.length);
    }),
    findDownstreamMatchIds: vi.fn(async (_matchId: string) => [] as string[]),
  };
  const forfeits = new MatchForfeitsService(
    db as never,
    undefined,
    undefined,
    bracketAdvance as never,
    undefined,
    undefined,
    status,
  );
  const penalties = new PenaltiesService(
    db as never,
    scoring as never,
    new FrozenResultsGuard(db as never, {} as never),
    undefined,
    forfeits,
    undefined,
    status,
  );
  const takeBack = () => forfeits.voidForfeit('forfeit-1', { userId: ORGANISER });
  const undo = () =>
    penalties.voidPenalty('card-black', { reason: 'wrong fighter' }, { userId: SCORER });
  return { db, bracketAdvance, clearedAfter, takeBack, undo };
}

type Db = ReturnType<typeof doors>['db'];

/** The database refuses the `nth` update of `table` with `error`, and only that one. */
function refuseUpdate(
  db: Db,
  table: string,
  nth: number,
  error: { message: string; code?: string },
) {
  const seeded = db.from.getMockImplementation()!;
  let updates = 0;
  db.from.mockImplementation((name: string) => {
    const chain = seeded(name);
    if (name !== table) return chain;
    const update = chain.update;
    chain.update = vi.fn((row: unknown) =>
      ++updates === nth ? supabaseChain({ data: null, error }) : update(row as never),
    ) as never;
    return chain;
  });
}

/** The card's forfeit as the first try left it: its writes applied in order. */
function recordAfter(db: Db): SupabaseRow {
  return writesTo(db, 'match_forfeits')
    .filter((write) => write.op === 'update' && scopedTo(write, 'id') === 'forfeit-1')
    .reduce<SupabaseRow>((row, write) => ({ ...row, ...(write.row as SupabaseRow) }), {
      ...FORFEIT,
    });
}

/** The second try put the bout back, its fed slots cleared first. */
function putBack(again: ReturnType<typeof doors>) {
  expect(writesTo(again.db, 'matches').map((write) => write.row)).toEqual([
    expect.objectContaining(BEFORE_THE_CARD),
  ]);
  expect(again.bracketAdvance.clearDownstreamOf).toHaveBeenCalledWith('m1');
  // The slots were cleared before the bout's write, never after it.
  const boutWrite = again.db.writes.findIndex((write) => write.table === 'matches');
  expect(again.clearedAfter).toHaveLength(1);
  expect(again.clearedAfter[0]).toBeLessThanOrEqual(boutWrite);
}

describe('a take-back whose put-back fails', () => {
  it('clears the void and passes the error on: the organiser’s next try takes it back', async () => {
    const first = doors();
    refuseUpdate(first.db, 'matches', 1, { message: 'a lock' });

    await expect(first.takeBack()).rejects.toThrow('Match m1 was not put back');
    expect(writesTo(first.db, 'match_forfeits').map((write) => write.row)).toEqual([
      expect.objectContaining({ voided_by_user_id: ORGANISER }),
      expect.objectContaining({
        voided_at: null,
        voided_by_user_id: null,
        voided_by_staff_account_id: null,
      }),
    ]);

    const again = doors({ forfeit: recordAfter(first.db) });
    await expect(again.takeBack()).resolves.toMatchObject({ cascaded_forfeit_count: 0 });
    putBack(again);
  });

  it('the pad’s resend of the black card’s undo takes the forfeit back, then the card', async () => {
    const first = doors();
    refuseUpdate(first.db, 'matches', 1, { message: 'a lock' });

    await expect(first.undo()).rejects.toThrow('Match m1 was not put back');
    expect(writesTo(first.db, 'match_penalties')).toEqual([]);

    const again = doors({ forfeit: recordAfter(first.db) });
    await again.undo();
    putBack(again);
    expect(writesTo(again.db, 'match_penalties').map((write) => write.row)).toEqual([
      expect.objectContaining({ voided: true }),
    ]);
  });

  it('a clear that fails too is a fault in our words, never the database’s', async () => {
    quietFailedCalls();
    const first = doors();
    refuseUpdate(first.db, 'matches', 1, { message: 'a lock' });
    refuseUpdate(first.db, 'match_forfeits', 2, { code: '08006', message: 'host db-7 went away' });

    const fault = await first.takeBack().catch((error: unknown) => error);

    expect(fault).toBeInstanceOf(OwnWordsError);
    expect((fault as Error).message).toMatch(/^the clear of a forfeit void: /);
    expect((fault as Error).message).not.toContain('db-7');
  });
});
