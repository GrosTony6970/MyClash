import { beforeEach, describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { DATABASE_REFUSED_MESSAGE } from '../../common/database-failed';
import { OwnWordsError } from '../../common/log-reason';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import {
  BOARD_MATCH_SELECT,
  readBoardMatches,
  readBracketSlotSources,
  readFighterNames,
  readPools,
  readSwissRoundNumbers,
  type MatchRow,
} from './schedule-grid-reads';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

/**
 * The board's reads past the cut of 1,000 rows (ruling 1138): the bouts are paged by id and put in
 * the board's order here; the lookups are read in pieces of 200 ids.
 */
const nid = (n: number) => `x-${String(n).padStart(4, '0')}`;
const bout = (id: string, over: Partial<MatchRow> = {}): Record<string, unknown> => ({
  id,
  match_number_label: id,
  status: 'scheduled',
  lice_id: null,
  scheduled_at: null,
  started_at: null,
  ended_at: null,
  phase_id: 'ph-1',
  pool_id: null,
  bracket_slot_id: null,
  swiss_round_id: null,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  planned_duration_override_minutes: null,
  ...over,
});

describe('readBoardMatches', () => {
  it('reads every bout by id: the 1001st is on the board', async () => {
    const rows = Array.from({ length: 1001 }, (_, i) => bout(nid(i)));
    const db = mockSupabase({ matches: { rows, maxRows: 1000 } });

    const read = await readBoardMatches(db.service as never, ['ph-1']);

    expect(read).toHaveLength(1001);
    expect(read.at(-1)?.id).toBe(nid(1000));
    // The double ignores the projection and the filters' arguments: all are pinned.
    expect(selectsFor(db.from, 'matches')).toEqual(Array(3).fill(BOARD_MATCH_SELECT));
    expect(BOARD_MATCH_SELECT).toContain('red_team_id, blue_team_id');
    expect(filtersFor(db.from, 'matches', 'in')).toEqual(Array(3).fill(['phase_id', ['ph-1']]));
    expect(filtersFor(db.from, 'matches', 'order')).toEqual(
      Array(3).fill(['id', { ascending: true }]),
    );
    expect(filtersFor(db.from, 'matches', 'gt')).toEqual([
      ['id', nid(999)],
      ['id', nid(1000)],
    ]);
    expect(filtersFor(db.from, 'matches', 'limit')).toEqual(Array(3).fill([1000]));
  });

  it('reads the Phases in pieces of 200: the 201st Phase is read too', async () => {
    const phaseIds = Array.from({ length: 201 }, (_, i) => `ph-${nid(i)}`);
    const rows = [bout('a', { phase_id: phaseIds[0] }), bout('b', { phase_id: phaseIds[200] })];
    const db = mockSupabase({ matches: { rows } });

    const read = await readBoardMatches(db.service as never, phaseIds);

    expect(read.map((m) => m.id)).toEqual(['a', 'b']);
    const asked = filtersFor(db.from, 'matches', 'in').map((args) => (args[1] as string[]).length);
    // Each piece is read until a page comes back empty: two pages of piece 1, two of piece 2.
    expect(asked).toEqual([200, 200, 1, 1]);
  });

  it('reads nothing for no Phases', async () => {
    const db = mockSupabase({ matches: { rows: [bout('a')] } });
    await expect(readBoardMatches(db.service as never, [])).resolves.toEqual([]);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('answers a refused page in our words, never the database text', async () => {
    const db = mockSupabase({ matches: { data: null, error: { message: 'boom' } } });
    const read = readBoardMatches(db.service as never, ['ph-1']);
    await expect(read).rejects.toBeInstanceOf(OwnWordsError);
    await expect(read).rejects.toThrow('a paged read of the schedule board: no code');
  });

  it('answers a page the database refused by its code as a 400 in our words', async () => {
    const db = mockSupabase({ matches: { data: null, error: { message: 'boom', code: '22P02' } } });
    const read = readBoardMatches(db.service as never, ['ph-1']);
    await expect(read).rejects.toBeInstanceOf(BadRequestException);
    await expect(read).rejects.toThrow(DATABASE_REFUSED_MESSAGE);
  });

  describe('the order after paging', () => {
    const orderOf = async (rows: Array<Record<string, unknown>>) => {
      const db = mockSupabase({ matches: { rows } });
      return (await readBoardMatches(db.service as never, ['ph-1'])).map((m) => m.id);
    };

    it('puts a placed bout before an unplaced one, by instant, not by text', async () => {
      expect(
        await orderOf([
          bout('unplaced'),
          // 10:00 at +02:00 is 08:00Z: earlier than 09:00Z although its text sorts later.
          bout('late', { scheduled_at: '2026-06-06T09:00:00.000Z' }),
          bout('early', { scheduled_at: '2026-06-06T10:00:00+02:00' }),
        ]),
      ).toEqual(['early', 'late', 'unplaced']);
    });

    it('breaks a tie of instant by label, a missing label last, then by id', async () => {
      const at = '2026-06-06T08:00:00.000Z';
      expect(
        await orderOf([
          bout('c', { scheduled_at: at, match_number_label: null }),
          bout('b2', { scheduled_at: at, match_number_label: 'P1-M1' }),
          bout('b1', { scheduled_at: at, match_number_label: 'P1-M1' }),
          bout('a', { scheduled_at: at, match_number_label: 'P1-M0' }),
        ]),
      ).toEqual(['a', 'b1', 'b2', 'c']);
    });

    it('reads the zero-padded Pool labels and the bracket codes in the order the database gives', async () => {
      expect(
        await orderOf([
          bout('sf', { match_number_label: 'SF-1' }),
          bout('m10', { match_number_label: 'L01-P01-M10' }),
          bout('qf', { match_number_label: 'QF-1' }),
          bout('m02', { match_number_label: 'L01-P01-M02' }),
          bout('p2', { match_number_label: 'L01-P02-M01' }),
          bout('none', { match_number_label: null }),
        ]),
      ).toEqual(['m02', 'm10', 'p2', 'qf', 'sf', 'none']);
    });
  });
});

describe('the lookups by id', () => {
  const ids = Array.from({ length: 201 }, (_, i) => nid(i));

  it('reads the pools in two pieces, 200 then 1', async () => {
    const db = mockSupabase({
      pools: { rows: ids.map((id, i) => ({ id, name: `Pool ${i}`, sort_order: i })) },
    });
    const pools = await readPools(db.service as never, ids);
    expect(pools.size).toBe(201);
    expect(selectsFor(db.from, 'pools')).toEqual(Array(2).fill('id, name, tier, sort_order'));
    expect(
      filtersFor(db.from, 'pools', 'in').map((a) => [a[0], (a[1] as string[]).length]),
    ).toEqual([
      ['id', 200],
      ['id', 1],
    ]);
    expect(filtersFor(db.from, 'pools', 'limit')).toEqual([[200], [1]]);
  });

  it('reads the bracket slots in two pieces and keeps their sources', async () => {
    const db = mockSupabase({
      bracket_slots: {
        rows: ids.map((id) => ({
          id,
          round: 2,
          source_a_type: 'winner_of',
          source_a_ref: 'R1P1',
          source_b_type: null,
          source_b_ref: null,
        })),
      },
    });
    const slots = await readBracketSlotSources(db.service as never, ids);
    expect(slots.size).toBe(201);
    expect(slots.get(nid(200))).toEqual({
      round: 2,
      sourceAType: 'winner_of',
      sourceARef: 'R1P1',
      sourceBType: null,
      sourceBRef: null,
    });
    expect(selectsFor(db.from, 'bracket_slots')).toEqual(
      Array(2).fill('id, round, source_a_type, source_a_ref, source_b_type, source_b_ref'),
    );
    expect(
      filtersFor(db.from, 'bracket_slots', 'in').map((a) => [a[0], (a[1] as string[]).length]),
    ).toEqual([
      ['id', 200],
      ['id', 1],
    ]);
    expect(filtersFor(db.from, 'bracket_slots', 'limit')).toEqual([[200], [1]]);
  });

  it('reads the Swiss rounds in two pieces', async () => {
    const db = mockSupabase({
      swiss_rounds: { rows: ids.map((id, i) => ({ id, round_number: i + 1 })) },
    });
    const rounds = await readSwissRoundNumbers(db.service as never, ids);
    expect(rounds.get(nid(200))).toBe(201);
    expect(selectsFor(db.from, 'swiss_rounds')).toEqual(Array(2).fill('id, round_number'));
    expect(
      filtersFor(db.from, 'swiss_rounds', 'in').map((a) => [a[0], (a[1] as string[]).length]),
    ).toEqual([
      ['id', 200],
      ['id', 1],
    ]);
    expect(filtersFor(db.from, 'swiss_rounds', 'limit')).toEqual([[200], [1]]);
  });

  it('reads 201 names in two pieces, none paged: the 201st name is read', async () => {
    const db = mockSupabase({
      vw_tournament_query_matches: {
        rows: ids.map((id, i) => ({ match_id: id, red_name: ` Red ${i} `, blue_name: null })),
      },
    });
    const names = await readFighterNames(db.service as never, ids);
    expect(names.size).toBe(201);
    expect(names.get(nid(200))).toEqual({ red: 'Red 200', blue: null });
    const view = 'vw_tournament_query_matches';
    expect(selectsFor(db.from, view)).toEqual(Array(2).fill('match_id, red_name, blue_name'));
    expect(filtersFor(db.from, view, 'in').map((a) => [a[0], (a[1] as string[]).length])).toEqual([
      ['match_id', 200],
      ['match_id', 1],
    ]);
    expect(filtersFor(db.from, view, 'limit')).toEqual([[200], [1]]);
    expect(filtersFor(db.from, view, 'gt')).toEqual([]);
  });

  it('fails a refused lookup in our words, not a card without its name', async () => {
    const db = mockSupabase({
      vw_tournament_query_matches: { data: null, error: { message: 'boom' } },
    });
    await expect(readFighterNames(db.service as never, ['m1'])).rejects.toBeInstanceOf(
      OwnWordsError,
    );
  });

  // The read's own name is the one clue a failed piece leaves in the log (ruling 867).
  it.each([
    ['pools', readPools],
    ['bracket_slots', readBracketSlotSources],
    ['swiss_rounds', readSwissRoundNumbers],
    ['vw_tournament_query_matches', readFighterNames],
  ] as const)('names the read of %s when a piece of it is refused', async (table, read) => {
    const db = mockSupabase({ [table]: { data: null, error: { message: 'boom' } } });
    await expect(read(db.service as never, ['x1'])).rejects.toThrow(
      new OwnWordsError(`the read of ${table}: no code`),
    );
  });

  it('reads nothing for no ids', async () => {
    const db = mockSupabase({ pools: { rows: [] } });
    expect((await readPools(db.service as never, [])).size).toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });
});
