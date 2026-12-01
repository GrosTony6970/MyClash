import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SlotStamp } from '@myclash/types/lineups';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { checkedStamps, insertKeepingWho, STAMP_KEYS, stampKeyOf } from './slot-stamps';

/** Lyon (red) against Paris (blue). Ben left Lyon: his row is retired, and no read asks it. */
const LYON_PARIS = { id: 'm1', redTeamId: 'lyon', blueTeamId: 'paris' };
const ROWS = [
  { id: 'row-anna', team_id: 'lyon' },
  { id: 'row-chloe', team_id: 'lyon' },
  { id: 'row-ben', team_id: 'lyon', retired_at: '2026-11-30T10:00:00Z' },
  { id: 'row-marc', team_id: 'paris' },
];
const stamp = (teamSlotId: string | null, position: number): SlotStamp => ({
  teamSlotId,
  position,
});
const NOBODY = {
  red_team_slot_id: null,
  red_position: null,
  blue_team_slot_id: null,
  blue_position: null,
};

/** What a 23503 of `key` reads. */
const missing = (key: string) => ({
  code: '23503',
  message: `insert or update on table "x" violates foreign key constraint "${key}"`,
});

let warned: () => string[];

beforeEach(() => {
  vi.restoreAllMocks();
  warned = warningsOf('SlotStamps');
});

describe('checkedStamps', () => {
  const check = async (
    sent: Parameters<typeof checkedStamps>[2],
    bout: Parameters<typeof checkedStamps>[1] = LYON_PARIS,
  ) => {
    const db = mockSupabase({ team_slots: { rows: ROWS } });
    return { db, columns: await checkedStamps(db.service as never, bout, sent) };
  };

  it.each<[string, Parameters<typeof checkedStamps>[2]]>([
    ['keys', {}],
    ['stamp', { red: null, blue: undefined }],
  ])('no %s: null columns, and nothing is read', async (_, sent) => {
    const { db, columns } = await check(sent);

    expect(columns).toEqual(NOBODY);
    expect(db.from).not.toHaveBeenCalled();
    expect(warned()).toEqual([]);
  });

  it('both sides, in one read of the rows named', async () => {
    const { db, columns } = await check({ red: stamp('row-anna', 1), blue: stamp('row-marc', 2) });

    expect(columns).toEqual({
      red_team_slot_id: 'row-anna',
      red_position: 1,
      blue_team_slot_id: 'row-marc',
      blue_position: 2,
    });
    expect(selectsFor(db.from, 'team_slots')).toEqual(['id, team_id']);
    expect(filtersFor(db.from, 'team_slots', 'in')).toEqual([['id', ['row-anna', 'row-marc']]]);
    expect(filtersFor(db.from, 'team_slots', 'is')).toEqual([]);
    expect(warned()).toEqual([]);
  });

  it('a number with no named member is stored as the number, and nothing is read', async () => {
    const { db, columns } = await check({ red: stamp(null, 3) });

    expect(columns).toEqual({ ...NOBODY, red_position: 3 });
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a retired row of the team is kept', async () => {
    const { columns } = await check({ red: stamp('row-ben', 2) });

    expect(columns).toEqual({ ...NOBODY, red_team_slot_id: 'row-ben', red_position: 2 });
    expect(warned()).toEqual([]);
  });

  it.each([
    ['of the other team', 'row-marc'],
    ['nobody knows', 'row-unknown'],
  ])("a row %s: that side's stamp is cleared and logged, the other kept", async (_, row) => {
    const { columns } = await check({ red: stamp(row, 1), blue: stamp('row-marc', 2) });

    expect(columns).toEqual({ ...NOBODY, blue_team_slot_id: 'row-marc', blue_position: 2 });
    expect(warned()).toEqual([
      `Match m1: the red stamp is not kept as sent (row ${row}, number 1): not a row of team lyon`,
    ]);
  });

  it('the same for blue', async () => {
    const { columns } = await check({ red: stamp('row-anna', 1), blue: stamp('row-chloe', 2) });

    expect(columns).toEqual({ ...NOBODY, red_team_slot_id: 'row-anna', red_position: 1 });
    expect(warned()).toEqual([
      'Match m1: the blue stamp is not kept as sent (row row-chloe, number 2): not a row of team paris',
    ]);
  });

  it.each([0, 11, -1, 40_000])('the number %i is cleared with its row, and not read', async (n) => {
    const { db, columns } = await check({ red: stamp('row-anna', n) });

    expect(columns).toEqual(NOBODY);
    expect(db.from).not.toHaveBeenCalled();
    expect(warned()).toEqual([
      `Match m1: the red stamp is not kept as sent (row row-anna, number ${n}): no number of a team`,
    ]);
  });

  it.each([1, 10])('the number %i is kept', async (n) => {
    const { columns } = await check({ blue: stamp('row-marc', n) });

    expect(columns).toEqual({ ...NOBODY, blue_team_slot_id: 'row-marc', blue_position: n });
  });

  it('a side that is no team has its stamp cleared, and nothing is read', async () => {
    const individual = { id: 'm1', redTeamId: null, blueTeamId: null };
    const { db, columns } = await check(
      { red: stamp('row-anna', 1), blue: stamp(null, 2) },
      individual,
    );

    expect(columns).toEqual(NOBODY);
    expect(db.from).not.toHaveBeenCalled();
    expect(warned()).toEqual([
      'Match m1: the red stamp is not kept as sent (row row-anna, number 1): no team was found on that side',
      'Match m1: the blue stamp is not kept as sent (row null, number 2): no team was found on that side',
    ]);
  });

  it('a read that fails is a fault, never an unknown row', async () => {
    const db = mockSupabase({ team_slots: { rows: ROWS } });
    failCall(db.from, { table: 'team_slots', verb: 'select' });

    await expect(
      checkedStamps(db.service as never, LYON_PARIS, { red: stamp('row-anna', 1) }),
    ).rejects.toEqual(new OwnWordsError(lostOf('the read of team_slots')));
    expect(warned()).toEqual([]);
  });
});

describe('stampKeyOf', () => {
  it('names each of the five keys, by its code and its name', () => {
    expect(STAMP_KEYS).toEqual([
      'exchanges_red_team_slot_id_fkey',
      'exchanges_blue_team_slot_id_fkey',
      'match_penalties_team_slot_id_fkey',
      'match_protests_team_slot_id_fkey',
      'match_lineups_team_slot_id_fkey',
    ]);
    for (const key of STAMP_KEYS) expect(stampKeyOf(missing(key))).toBe(key);
  });

  it('no other key, no other code, no error', () => {
    expect(stampKeyOf(missing('exchanges_match_id_fkey'))).toBeNull();
    expect(stampKeyOf({ ...missing('exchanges_red_team_slot_id_fkey'), code: '23505' })).toBeNull();
    expect(stampKeyOf({ code: '23503' })).toBeNull();
    expect(stampKeyOf(null)).toBeNull();
  });
});

describe('insertKeepingWho', () => {
  const WHO = {
    red_team_slot_id: 'row-anna',
    red_position: 1,
    blue_team_slot_id: 'row-marc',
    blue_position: 2,
  };
  type Answer = { data: string | null; error: { code: string; message: string } | null };
  const SAVED: Answer = { data: 'the hit', error: null };
  const refused = (key: string): Answer => ({ data: null, error: missing(key) });
  /** An insert that answers these in turn, the last one for good. */
  const inserts = (...answers: Answer[]) => {
    const sent: Array<typeof WHO> = [];
    return {
      sent,
      insert: async (stamps: typeof WHO) => {
        sent.push(stamps);
        return answers[Math.min(sent.length, answers.length) - 1] as Answer;
      },
    };
  };

  it('an insert that lands is the only one', async () => {
    const t = inserts(SAVED);

    expect(await insertKeepingWho(t.insert, WHO, 'Match m1')).toEqual({ ...SAVED, stamps: WHO });
    expect(t.sent).toEqual([WHO]);
    expect(warned()).toEqual([]);
  });

  it('a row deleted since the check: once more, that stamp cleared and the other kept', async () => {
    const t = inserts(refused('exchanges_red_team_slot_id_fkey'), SAVED);
    const left = { ...WHO, red_team_slot_id: null, red_position: null };

    expect(await insertKeepingWho(t.insert, WHO, 'Match m1')).toEqual({ ...SAVED, stamps: left });
    expect(t.sent).toEqual([WHO, left]);
    expect(warned()).toEqual([
      `Match m1: the row of a stamp was deleted (exchanges_red_team_slot_id_fkey): ${JSON.stringify(WHO)}`,
    ]);
  });

  it('both rows deleted: once for each', async () => {
    const t = inserts(
      refused('exchanges_blue_team_slot_id_fkey'),
      refused('exchanges_red_team_slot_id_fkey'),
      SAVED,
    );

    await insertKeepingWho(t.insert, WHO, 'Match m1');

    expect(t.sent).toEqual([WHO, { ...WHO, blue_team_slot_id: null, blue_position: null }, NOBODY]);
    expect(warned()).toHaveLength(2);
  });

  it('a key still refused with its stamp cleared is answered as it is', async () => {
    const t = inserts(refused('exchanges_red_team_slot_id_fkey'));

    const answer = await insertKeepingWho(t.insert, WHO, 'Match m1');

    expect(answer.error?.code).toBe('23503');
    expect(t.sent).toHaveLength(2);
  });

  it('any other error is the caller’s, after one insert', async () => {
    const t = inserts(refused('exchanges_match_id_fkey'));

    const answer = await insertKeepingWho(t.insert, WHO, 'Match m1');

    expect(answer).toEqual({ ...refused('exchanges_match_id_fkey'), stamps: WHO });
    expect(t.sent).toEqual([WHO]);
  });

  it('a line-up keeps its number', async () => {
    const sent: object[] = [];
    const insert = async (who: { team_slot_id: string | null; position: number }) => {
      sent.push(who);
      return sent.length === 1 ? refused('match_lineups_team_slot_id_fkey') : SAVED;
    };

    await insertKeepingWho(insert, { team_slot_id: 'row-anna', position: 1 }, 'Match m1');

    expect(sent).toEqual([
      { team_slot_id: 'row-anna', position: 1 },
      { team_slot_id: null, position: 1 },
    ]);
  });
});
