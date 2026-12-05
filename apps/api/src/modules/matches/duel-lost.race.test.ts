import { afterEach, describe, expect, it, vi } from 'vitest';
import { scopedTo, writesTo } from '../../common/testing/supabase-chain';
import { NOW, RUNNING, refusalOf, row } from './clock-late-press.fixtures';
import { BOUT } from './scoring.service.corrections.fixtures';
import { duelRules } from './scoring.service.duels.fixtures';
import { BLUE_LEADS, CLOSED, ROUND_1_CLOSED, STAFF, endRound, series } from './round-end.fixtures';

/**
 * Two tablets end one duel (plan "Races named"): an "End round" and a "Duel lost", each read the
 * bout before the other's write landed. The bout is written only as its press read it (the round
 * open, no break, not completed), so the FIRST write wins; the second press is asked every rule
 * again, and answered as any second press is.
 *
 * Paris (red) meets Lyon (blue) in a bracket bout of 4 duels that stops when decided.
 */

const STOP_AT_4 = duelRules({ bracket: { count: 4, fightAll: false } });

type Bouts = ReturnType<typeof series>['bouts'];
type Db = ReturnType<typeof series>['db'];

/** Tablet A's write lands once, just after tablet B's first read of the bout: B keeps what it read. */
function landsAfterFirstRead(db: Db, write: () => void): void {
  const real = db.service.from;
  let landed = false;
  db.service.from = vi.fn((table: string) => {
    const chain = real(table);
    if (table === 'matches' && !landed) {
      landed = true;
      write();
    }
    return chain;
  }) as never;
}

/** The bout's writes land as the database lands them: on the row their filters still choose. */
function writesLand(db: Db, bouts: Bouts): void {
  const record = db.writes.push.bind(db.writes);
  db.writes.push = (...writes) => {
    for (const write of writes) {
      if (write.table !== 'matches' || write.op !== 'update') continue;
      queueMicrotask(() => {
        const bout = bouts[0]!;
        const chosen = write.filters.every(({ method, args: [column, value] }) =>
          method === 'eq' ? bout[column as string] === value : bout[column as string] !== value,
        );
        if (chosen) bouts[0] = { ...bout, ...(write.row as object) };
      });
    }
    return record(...writes);
  };
}

describe('two tablets end one duel: the first press wins', () => {
  // Lyon (blue) leads duel 1 2–1. Tablet A's "End round" gives it to Lyon. Tablet B's "Duel lost"
  // by Lyon read the bout before A's write landed: written, it would give the duel to Paris.
  const aClosedIt = (bouts: Bouts) => {
    bouts[0] = { ...bouts[0]!, ...ROUND_1_CLOSED, status: 'paused' };
  };

  afterEach(() => {
    vi.useRealTimers();
  });

  it('B pressed now: B meets `round_awaits_advance`; duel 1 stays Lyon’s, no line', async () => {
    const { db, bouts, scoring } = series(BLUE_LEADS, RUNNING, { match_rules: STOP_AT_4 });
    writesLand(db, bouts);
    landsAfterFirstRead(db, () => aClosedIt(bouts));

    expect(await refusalOf(scoring.endRoundOnTime(BOUT, STAFF, null, 'blue'))).toEqual({
      status: 400,
      code: 'round_awaits_advance',
    });
    await Promise.resolve();
    expect(bouts[0]).toMatchObject({ rounds_json: [CLOSED], blue_round_wins: 1 });
    expect(writesTo(db, 'match_events')).toEqual([]);
  });

  it('B sent late: B is answered with duel 1 as A closed it; duel 1 stays Lyon’s', async () => {
    vi.useFakeTimers({ now: new Date(NOW) });
    const timeline = [...RUNNING, row(2, 'round_end', '10:01:30', { client_uuid: 'tablet-a' })];
    const { db, bouts, scoring } = series(BLUE_LEADS, timeline, { match_rules: STOP_AT_4 });
    writesLand(db, bouts);
    landsAfterFirstRead(db, () => aClosedIt(bouts));

    await expect(
      scoring.endRoundOnTime(BOUT, STAFF, endRound('10:01:20'), 'blue'),
    ).resolves.toEqual({ redScore: 1, blueScore: 2 });
    await Promise.resolve();
    expect(bouts[0]).toMatchObject({ rounds_json: [CLOSED], blue_round_wins: 1 });
  });

  it('"End round" with no loss, on a best-of 3 of one Fighter a side, as before: the leader’s round, on the bout as read', async () => {
    const { db, scoring } = series();

    await expect(scoring.endRoundOnTime(BOUT, STAFF)).resolves.toEqual({
      redScore: 1,
      blueScore: 2,
    });

    const write = writesTo(db, 'matches')[0];
    expect(write?.row).toMatchObject({ ...ROUND_1_CLOSED, current_round: 1 });
    expect(
      ['id', 'current_round', 'awaiting_round_advance'].map((c) => scopedTo(write, c)),
    ).toEqual([BOUT, 1, false]);
    expect(write?.filters).toContainEqual({ method: 'neq', args: ['status', 'completed'] });
  });
});
