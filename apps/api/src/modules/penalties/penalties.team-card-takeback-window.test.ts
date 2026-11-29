import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  scopedTo,
  writesTo,
  type RecordedWrite,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  BLACK_CARD,
  ENDED_BY_THE_CARD,
  RECORD,
  TEAM_BOUT,
  cardOf,
  teamCardBout,
  written,
} from './penalties.team-card.fixtures';

/**
 * An organiser takes back the team black card's forfeit while the tablet sends the card again
 * (G2.1, ruling 1145). The take-back writes twice: the record's void and the bout put back. A
 * resend that lands between the two writes must not end the bout again: so the void comes first.
 *
 * The double applies no write. So the take-back runs once, and each moment of it (after none, one,
 * then both of its writes) is seeded for a resend of its own.
 */

/** When the organiser takes the forfeit back: after the card was saved. */
const TAKEN_BACK_AT = '2026-11-25T10:05:00.000Z';

/** The bout and the card's record as they stand after the take-back's first `count` writes. */
function after(writes: readonly RecordedWrite[], count: number) {
  let bout: SupabaseRow = { ...TEAM_BOUT, ...ENDED_BY_THE_CARD };
  let record: SupabaseRow = { ...RECORD };
  for (const write of writes.slice(0, count)) {
    if (write.op !== 'update') continue;
    const patch = write.row as SupabaseRow;
    if (write.table === 'matches' && scopedTo(write, 'id') === 'm1') bout = { ...bout, ...patch };
    if (write.table === 'match_forfeits' && scopedTo(write, 'id') === 'ff-m1') {
      record = { ...record, ...patch };
    }
  }
  return { bout, record };
}

describe('a team black card sent again while its forfeit is being taken back', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(TAKEN_BACK_AT));
  });
  afterEach(() => vi.useRealTimers());

  it('the take-back voids the record before it puts the bout back', async () => {
    const takeBack = teamCardBout({ bout: ENDED_BY_THE_CARD, forfeits: [RECORD] });
    await takeBack.forfeits.voidForfeit('ff-m1', { userId: 'organiser-1' });

    const order = takeBack.db.writes
      .filter((write) => write.op === 'update')
      .map((write) => write.table);
    expect(order).toEqual(['match_forfeits', 'matches']);
    expect(written(takeBack.db, 'match_forfeits', 'update')).toEqual([
      expect.objectContaining({ voided_at: TAKEN_BACK_AT, voided_by_user_id: 'organiser-1' }),
    ]);
    expect(written(takeBack.db, 'matches', 'update')).toEqual([
      expect.objectContaining({ status: 'running', winner_team_id: null }),
    ]);
  });

  it('a resend at any moment of the take-back leaves a bout back in play alone', async () => {
    const takeBack = teamCardBout({ bout: ENDED_BY_THE_CARD, forfeits: [RECORD] });
    await takeBack.forfeits.voidForfeit('ff-m1', { userId: 'organiser-1' });
    const writes = takeBack.db.writes;

    const inPlay: number[] = [];
    for (let count = 0; count <= writes.length; count += 1) {
      const { bout, record } = after(writes, count);
      if (bout['status'] === 'completed') continue;
      inPlay.push(count);
      // The bout is back in play here: the tablet's resend arrives now.
      const again = teamCardBout({ bout, cards: [cardOf()], forfeits: [record] });
      await expect(again.send(BLACK_CARD)).resolves.toMatchObject({ id: 'card-new' });
      expect(writesTo(again.db, 'match_forfeits')).toEqual([]);
      expect(written(again.db, 'matches', 'update')).toEqual([]);
      expect(again.completion.onMatchCompleted).not.toHaveBeenCalled();
    }
    // The moment after the bout's put-back is seeded, so the loop above checked something.
    expect(inPlay).toEqual([writes.length]);
  });
});
