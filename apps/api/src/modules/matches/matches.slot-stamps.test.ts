import type { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { MatchesService } from './matches.service';
import {
  BOUT,
  hit,
  RUNNING_EVENT,
  setup,
  storedBout,
} from './scoring.service.corrections.fixtures';

/**
 * A hit of a team bout records who was on the piste (rulings 1179, 1180, 1183): the member's row of
 * the team and the number, for each side. Lyon is red: Anna holds Slot 1, Chloé is a Reserve, Ben
 * left (his row is retired). Marc is of Paris, blue.
 */
const ROWS = [
  { id: 'row-anna', team_id: 'lyon', position: 1 },
  { id: 'row-chloe', team_id: 'lyon', position: null },
  { id: 'row-ben', team_id: 'lyon', position: 2, retired_at: '2026-11-30T10:00:00Z' },
  { id: 'row-marc', team_id: 'paris', position: 1 },
];
const TEAM_BOUT = {
  id: 'm1',
  status: 'running',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: 'lyon',
  blue_team_id: 'paris',
  current_round: 1,
  awaiting_round_advance: false,
  match_rules: { ruleset_config: {}, scoring_config_json: {} },
};
const FIGHTERS = {
  red_registration_id: 'reg-red',
  blue_registration_id: 'reg-blue',
  red_team_id: null,
  blue_team_id: null,
};
/** What `createExchange` read of `matches` before 2a: no read more. */
const ROUND_READ =
  'status, current_round, awaiting_round_advance, ' +
  'red_registration_id, blue_registration_id, red_team_id, blue_team_id';
const RULES_READ =
  'id, match_rules(ruleset_code, ruleset_version, ruleset_config, scoring_config_json)';

/** The body of a pad of before 2b: no stamp key. */
const HIT = {
  clientUuid: 'uuid-new',
  sequence: 4,
  type: 'clean',
  occurredAt: '2026-12-01T10:00:00.000Z',
  firstStrikerColor: 'red',
  firstStrikeValue: 2,
};
const NOBODY = {
  red_team_slot_id: null,
  red_position: null,
  blue_team_slot_id: null,
  blue_position: null,
};
const MARC = { blue_team_slot_id: 'row-marc', blue_position: 1 };

const MISS = { data: null, error: null };
const SAVED = { data: { id: 'ex-new' }, error: null };
const keyGone = (key: string) => ({
  data: null,
  error: {
    code: '23503',
    message: `insert or update on table "exchanges" violates foreign key constraint "${key}"`,
  },
});
const SEQUENCE_TAKEN = {
  data: null,
  error: {
    code: '23505',
    message: 'duplicate key value violates unique constraint "exchanges_match_id_sequence_key"',
  },
};

function pad(
  exchanges: TableSeed = [MISS, SAVED],
  bout: Record<string, unknown> = {},
  rows: Array<Record<string, unknown>> = ROWS,
) {
  const db = mockSupabase({
    match_events: { rows: [] },
    exchanges,
    matches: { rows: [{ ...TEAM_BOUT, ...bout }] },
    team_slots: { rows },
  });
  const scoring = {
    recomputeMatchScore: vi.fn().mockResolvedValue({ redScore: 0, blueScore: 0 }),
    recomputeSheetAgain: vi.fn().mockResolvedValue({ redScore: 0, blueScore: 0 }),
  };
  const service = new MatchesService(
    db as never,
    scoring as never,
    {} as never,
    {} as never,
    {} as never,
  );
  const send = (over: object = {}) =>
    service.createExchange('m1', { ...HIT, ...over } as never, undefined);
  const inserted = () =>
    writesTo(db, 'exchanges').map((write) => write.row as Record<string, unknown>);
  return { db, scoring, send, inserted };
}

/** The stamp columns of a row, alone. */
const whoOf = (row: Record<string, unknown> | undefined) =>
  Object.fromEntries(Object.keys(NOBODY).map((column) => [column, row?.[column]]));

let warned: () => string[];

beforeEach(() => {
  vi.restoreAllMocks();
  warned = warningsOf('SlotStamps');
});

describe('a hit records who was on', () => {
  it('a pad of before: the row as it was, null stamps, and no read of team_slots', async () => {
    const t = pad();

    await expect(t.send()).resolves.toEqual(SAVED.data);

    const [row] = t.inserted();
    expect(row).toEqual({
      client_uuid: 'uuid-new',
      match_id: 'm1',
      round_number: 1,
      sequence: 4,
      type: 'clean',
      occurred_at: HIT.occurredAt,
      recorded_at: expect.any(String),
      clock_time_ms: null,
      duration_since_prev_ms: null,
      first_striker_color: 'red',
      first_strike_value: 2,
      afterblow_value: null,
      first_strike_target: null,
      afterblow_target: null,
      no_exchange_reason: null,
      red_score_delta: 2,
      blue_score_delta: 0,
      staff_account_id: null,
      voided: false,
      ...NOBODY,
    });
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
    expect(warned()).toEqual([]);
  });

  it.each<[string, object, object]>([
    [
      'Anna, Slot 1',
      { redStamp: { teamSlotId: 'row-anna', position: 1 } },
      { red_team_slot_id: 'row-anna', red_position: 1 },
    ],
    [
      'Chloé, a Reserve, as number 2',
      { redStamp: { teamSlotId: 'row-chloe', position: 2 } },
      { red_team_slot_id: 'row-chloe', red_position: 2 },
    ],
    ['an empty Slot 3', { redStamp: { teamSlotId: null, position: 3 } }, { red_position: 3 }],
    [
      'Ben, whose row is retired',
      { redStamp: { teamSlotId: 'row-ben', position: 2 } },
      { red_team_slot_id: 'row-ben', red_position: 2 },
    ],
    ['Marc, for blue', { blueStamp: { teamSlotId: 'row-marc', position: 1 } }, MARC],
  ])('%s', async (_, body, who) => {
    const t = pad();

    await t.send(body);

    expect(whoOf(t.inserted()[0])).toEqual({ ...NOBODY, ...who });
    expect(t.scoring.recomputeMatchScore).toHaveBeenCalledWith('m1', undefined);
    expect(warned()).toEqual([]);
  });

  it('reads the bout as it did before 2a, stamps or not', async () => {
    for (const body of [{}, { redStamp: { teamSlotId: 'row-anna', position: 1 } }]) {
      const t = pad();
      await t.send(body);
      expect(selectsFor(t.db.from, 'matches')).toEqual([ROUND_READ, RULES_READ]);
    }
  });
});

describe('a stamp that is wrong is cleared, and the hit is saved', () => {
  it.each<[string, object, Record<string, unknown>, string]>([
    [
      'a row of Paris on Lyon’s side',
      { redStamp: { teamSlotId: 'row-marc', position: 1 } },
      {},
      'row row-marc, number 1): not a row of team lyon',
    ],
    [
      'the number 11',
      { redStamp: { teamSlotId: 'row-anna', position: 11 } },
      {},
      'row row-anna, number 11): no number of a team',
    ],
    [
      'a stamp on a bout of Fighters',
      { redStamp: { teamSlotId: 'row-anna', position: 1 } },
      FIGHTERS,
      'row row-anna, number 1): no team was found on that side',
    ],
  ])('%s', async (_, body, bout, why) => {
    const t = pad(undefined, bout);

    await expect(t.send(body)).resolves.toEqual(SAVED.data);

    expect(whoOf(t.inserted()[0])).toEqual(NOBODY);
    expect(warned()).toEqual([`Match m1: the red stamp is not kept as sent (${why}`]);
  });

  it('a read of team_slots that fails is a fault, and nothing is inserted', async () => {
    const t = pad();
    const failed = failCall(t.db.from, { table: 'team_slots', verb: 'select' });

    await expect(t.send({ redStamp: { teamSlotId: 'row-anna', position: 1 } })).rejects.toEqual(
      new OwnWordsError(lostOf('the read of team_slots')),
    );

    expect(failed()).toBe(true);
    expect(t.inserted()).toEqual([]);
    expect(t.scoring.recomputeMatchScore).not.toHaveBeenCalled();
  });
});

describe('a row deleted between the check and the insert', () => {
  const BOTH = {
    redStamp: { teamSlotId: 'row-anna', position: 1 },
    blueStamp: { teamSlotId: 'row-marc', position: 1 },
  };
  const ANNA_AND_MARC = { red_team_slot_id: 'row-anna', red_position: 1, ...MARC };
  const ANNA_GONE = keyGone('exchanges_red_team_slot_id_fkey');

  it('the hit is inserted again, that side cleared and the other kept', async () => {
    const t = pad([MISS, ANNA_GONE, SAVED]);

    await expect(t.send(BOTH)).resolves.toEqual(SAVED.data);

    expect(t.inserted().map(whoOf)).toEqual([ANNA_AND_MARC, { ...NOBODY, ...MARC }]);
    expect(t.inserted().map((row) => row['sequence'])).toEqual([4, 4]);
    expect(warned()).toEqual([
      'Match m1: the row of a stamp was deleted (exchanges_red_team_slot_id_fkey): ' +
        JSON.stringify(ANNA_AND_MARC),
    ]);
    expect(t.scoring.recomputeMatchScore).toHaveBeenCalledOnce();
  });

  it('its number is taken meanwhile: the append loop keeps the stamp cleared', async () => {
    const t = pad([
      MISS,
      ANNA_GONE,
      SEQUENCE_TAKEN,
      MISS, // no replay under this id
      { data: { sequence: 12 }, error: null },
      SEQUENCE_TAKEN,
      { data: { sequence: 13 }, error: null },
      SAVED,
    ]);

    await expect(t.send(BOTH)).resolves.toEqual(SAVED.data);

    const onlyMarc = { ...NOBODY, ...MARC };
    expect(t.inserted().map(whoOf)).toEqual([ANNA_AND_MARC, onlyMarc, onlyMarc, onlyMarc]);
    expect(t.inserted().map((row) => row['sequence'])).toEqual([4, 4, 13, 14]);
    expect(warned()).toHaveLength(1);
  });

  it('a row that goes while the hit is appended is cleared there too', async () => {
    const t = pad([
      MISS,
      SEQUENCE_TAKEN,
      MISS,
      { data: { sequence: 12 }, error: null },
      ANNA_GONE,
      SAVED,
    ]);

    await expect(t.send(BOTH)).resolves.toEqual(SAVED.data);

    expect(t.inserted().map(whoOf).at(-1)).toEqual({ ...NOBODY, ...MARC });
    expect(t.inserted().map((row) => row['sequence'])).toEqual([4, 13, 13]);
  });

  it('a bout that is gone: the stamp is cleared with the truth, and the key refuses the hit', async () => {
    const t = pad([MISS, keyGone('exchanges_match_id_fkey')], { id: 'another bout' });

    await expect(
      // A double: a hit that is priced reads the bout's rules first, and stops there.
      t.send({ type: 'double', redStamp: { teamSlotId: 'row-anna', position: 1 } }),
    ).rejects.toMatchObject({ response: { code: 'database_refused' } });

    expect(t.inserted().map(whoOf)).toEqual([NOBODY]);
    expect(warned()).toEqual([
      'Match m1: the red stamp is not kept as sent (row row-anna, number 1): no team was found on that side',
    ]);
  });

  it('the key of the bout is no stamp: refused after one insert', async () => {
    const t = pad([MISS, keyGone('exchanges_match_id_fkey'), SAVED]);

    const refused = await t.send(BOTH).then(
      () => null,
      (error: unknown) => error,
    );

    expect((refused as BadRequestException).getResponse()).toMatchObject({
      code: 'database_refused',
    });
    expect(t.inserted()).toHaveLength(1);
  });
});

describe('a hit sent again', () => {
  it('is the saved one: its stamp stays, and the new one is not read', async () => {
    const saved = {
      id: 'ex-1',
      client_uuid: 'uuid-new',
      match_id: 'm1',
      recorded_at: '2026-12-01T10:00:01Z',
      ...NOBODY,
    };
    const t = pad({ rows: [saved] });

    await expect(t.send({ redStamp: { teamSlotId: 'row-anna', position: 1 } })).resolves.toEqual(
      saved,
    );

    expect(t.db.writes).toEqual([]);
    expect(queriedTables(t.db.from)).not.toContain('team_slots');
  });
});

describe('two sends of one hit at once', () => {
  it('the second is answered with the first, with no insert more', async () => {
    const first = { id: 'ex-1', client_uuid: 'uuid-new', match_id: 'm1', ...NOBODY };
    const t = pad([MISS, SEQUENCE_TAKEN, { data: first, error: null }]);

    await expect(t.send({ redStamp: { teamSlotId: 'row-anna', position: 1 } })).resolves.toBe(
      first,
    );

    expect(t.inserted()).toHaveLength(1);
  });
});

describe('the score of a bout', () => {
  it('is the same with stamps and without', async () => {
    const teams = {
      red_registration_id: null,
      blue_registration_id: null,
      red_team_id: 'lyon',
      blue_team_id: 'paris',
      winner_registration_id: null,
      winner_team_id: null,
      status: 'running',
      end_reason: null,
      red_score: 0,
      blue_score: 0,
    };
    const sheet = [hit(1, 'red', 3), hit(2, 'blue', 2), hit(3, 'red', 1)];
    const stamped = sheet.map((row) => ({
      ...row,
      red_team_slot_id: 'row-anna',
      red_position: 1,
      ...MARC,
    }));

    const [plain, withWho] = [sheet, stamped].map((rows) =>
      setup(storedBout(teams), rows, RUNNING_EVENT),
    ) as [ReturnType<typeof setup>, ReturnType<typeof setup>];
    const scores = { redScore: 4, blueScore: 2 };

    await expect(plain.service.recomputeMatchScore(BOUT)).resolves.toEqual(scores);
    await expect(withWho.service.recomputeMatchScore(BOUT)).resolves.toEqual(scores);
    const written = { red_score: 4, blue_score: 2, updated_at: expect.any(String) };
    expect(plain.written()?.row).toEqual(written);
    expect(withWho.written()?.row).toEqual(written);
  });
});
