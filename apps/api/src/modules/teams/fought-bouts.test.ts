import { describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { PageReadFailed } from '../../common/read-every-row-by-id';
import { boutsFoughtBy } from './fought-bouts';

/**
 * Who fought a finished team Match (rulings 1182, 1194, 1198).
 *
 * The story: Lyon holds Anna (the whole day) and Chloé, whom David replaces at 12:00. Paris holds
 * Marc, whom Nina replaces at 12:00. Each bout says what was recorded of it, per team.
 */
const LYON = 'team-lyon';
const PARIS = 'team-paris';
const NAMES: Record<string, string> = { [LYON]: 'Lyon', [PARIS]: 'Paris' };
const at = (time: string) => `2026-12-01T${time}:00+00:00`;

const slot = (
  id: string,
  personId: string,
  teamId: string,
  live: { from?: string; to?: string; position?: number | null } = {},
): SupabaseRow => ({
  id,
  person_id: personId,
  team_id: teamId,
  tournament_id: 't-melee',
  position: live.position === undefined ? 2 : live.position,
  created_at: at(live.from ?? '08:00'),
  retired_at: live.to === undefined ? null : at(live.to),
  teams: { name: NAMES[teamId] },
});
const SLOTS = [
  slot('s-anna', 'anna', LYON, { position: 1 }),
  slot('s-chloe', 'chloe', LYON, { to: '12:00' }),
  slot('s-david', 'david', LYON, { from: '12:00' }),
  slot('s-marc', 'marc', PARIS, { to: '12:00', position: null }),
  slot('s-nina', 'nina', PARIS, { from: '12:00' }),
];

const bout = (id: string, time: string | null, over: SupabaseRow = {}): SupabaseRow => ({
  id,
  status: 'completed',
  red_team_id: LYON,
  blue_team_id: PARIS,
  started_at: time && at(time),
  scheduled_at: null,
  ended_at: time && at(time),
  ...over,
});
const lineup = (id: string, matchId: string, teamId: string, slotId: string | null, over = {}) => ({
  id,
  match_id: matchId,
  team_id: teamId,
  team_slot_id: slotId,
  voided: false,
  ...over,
});
type Stamp = [slotId: string | null, position: number | null];
const hit = (id: string, matchId: string, red: Stamp, blue: Stamp = [null, null], over = {}) => ({
  id,
  match_id: matchId,
  red_team_slot_id: red[0],
  red_position: red[1],
  blue_team_slot_id: blue[0],
  blue_position: blue[1],
  voided: false,
  ...over,
});

const EVERYONE = ['anna', 'chloe', 'david', 'marc', 'nina'];

function read(
  tables: {
    bouts: SupabaseRow[];
    lineups?: SupabaseRow[];
    hits?: SupabaseRow[];
    slots?: SupabaseRow[];
  },
  persons = EVERYONE,
) {
  const db = mockSupabase({
    team_slots: { rows: tables.slots ?? SLOTS },
    matches: { rows: tables.bouts },
    match_lineups: { rows: tables.lineups ?? [] },
    exchanges: { rows: tables.hits ?? [] },
  });
  const teams = boutsFoughtBy(db.service as never, persons);
  return { db, teams, answer: teams.then(({ fought }) => fought) };
}

/** Who holds each bout, as `bout@team`. */
async function pages(tables: Parameters<typeof read>[0], persons?: string[]) {
  const fought = await read(tables, persons).answer;
  return Object.fromEntries(
    [...fought].map(([person, bouts]) => [person, bouts.map((b) => `${b.matchId}@${b.teamId}`)]),
  );
}

describe('boutsFoughtBy: a team with a record is judged by who fought (ruling 1182)', () => {
  const LYON_ON_M1 = lineup('l-1', 'm-1', LYON, 's-chloe');

  it('is hers when a line-up names one of her rows, retired since or not', async () => {
    const { anna, chloe, david } = await pages({
      bouts: [bout('m-1', '10:00')],
      lineups: [LYON_ON_M1],
    });
    // Anna was live, and did not fight.
    expect([anna, chloe, david]).toEqual([undefined, [`m-1@${LYON}`], undefined]);
  });

  it('is hers when a hit is stamped with her row, red or blue, with no line-up', async () => {
    const tables = {
      bouts: [
        bout('m-1', '10:00'),
        bout('m-2', '11:00', { red_team_id: PARIS, blue_team_id: LYON }),
      ],
      hits: [hit('x-1', 'm-1', ['s-chloe', 2]), hit('x-2', 'm-2', [null, null], ['s-chloe', 2])],
    };
    const { anna, chloe } = await pages(tables);
    expect([anna, chloe]).toEqual([undefined, [`m-1@${LYON}`, `m-2@${LYON}`]]);
  });

  it('is hers by a stamp when the line-up names another member of the team', async () => {
    const { anna, chloe } = await pages({
      bouts: [bout('m-1', '10:00')],
      lineups: [LYON_ON_M1],
      hits: [hit('x-1', 'm-1', ['s-anna', 1])],
    });
    expect([anna, chloe]).toEqual([[`m-1@${LYON}`], [`m-1@${LYON}`]]);
  });

  it('is nobody’s of the team when only a number is recorded (ruling 1179)', async () => {
    const numberOnly = await pages({
      bouts: [bout('m-1', '10:00'), bout('m-2', '10:30'), bout('m-3', '10:45')],
      lineups: [lineup('l-1', 'm-1', LYON, null)],
      hits: [hit('x-2', 'm-2', [null, 3]), hit('x-3', 'm-3', [null, null], [null, 3])],
    });
    // m-3 is the other way round: Paris has the record, Lyon has none.
    expect(numberOnly).toEqual({
      anna: [`m-3@${LYON}`],
      chloe: [`m-3@${LYON}`],
      marc: [`m-1@${PARIS}`, `m-2@${PARIS}`],
    });
  });

  it('counts no voided line-up and no voided hit, as a record or as a fight', async () => {
    const { anna, chloe, david } = await pages({
      bouts: [bout('m-1', '10:00')],
      lineups: [lineup('l-1', 'm-1', LYON, 's-david', { voided: true })],
      hits: [hit('x-1', 'm-1', ['s-david', 2], [null, null], { voided: true })],
    });
    expect([anna, chloe, david]).toEqual([[`m-1@${LYON}`], [`m-1@${LYON}`], undefined]);
  });

  it('judges each team by its own record (ruling 1198)', async () => {
    const pairs = await pages({ bouts: [bout('m-1', '10:00')], lineups: [LYON_ON_M1] });
    // Lyon by who fought; Paris, with no record, by its roster at 10:00.
    expect(pairs).toEqual({ chloe: [`m-1@${LYON}`], marc: [`m-1@${PARIS}`] });
  });

  it('takes a record of one bout for that bout alone', async () => {
    const { anna } = await pages({
      bouts: [bout('m-1', '10:00'), bout('m-2', '11:00')],
      lineups: [LYON_ON_M1],
    });
    expect(anna).toEqual([`m-2@${LYON}`]);
  });
});

describe('boutsFoughtBy: a team with no record is judged by its roster at the time (ruling 1194)', () => {
  it('is hers when she was live then: not before she joined, not after she left', async () => {
    const pairs = await pages({ bouts: [bout('m-am', '10:00'), bout('m-pm', '15:00')] });
    expect(pairs).toEqual({
      anna: [`m-am@${LYON}`, `m-pm@${LYON}`],
      chloe: [`m-am@${LYON}`],
      david: [`m-pm@${LYON}`],
      marc: [`m-am@${PARIS}`],
      nina: [`m-pm@${PARIS}`],
    });
  });

  it('reads the times as instants, whatever the zone they are written in', async () => {
    const { chloe, david } = await pages({
      bouts: [bout('m-1', null, { started_at: '2026-12-01T13:30:00+02:00' })],
    });
    expect([chloe, david]).toEqual([[`m-1@${LYON}`], undefined]);
  });

  it('a bout starts with the roster of that moment: the change at 12:00 is in it', async () => {
    const { chloe, david } = await pages({ bouts: [bout('m-1', '12:00')] });
    expect([chloe, david]).toEqual([undefined, [`m-1@${LYON}`]]);
  });

  it('judges by the start when there is one, and a forfeit by its end', async () => {
    const pairs = await pages({
      bouts: [
        bout('m-long', '11:00', { ended_at: at('13:00') }),
        bout('m-forfeit', null, { ended_at: at('11:30') }),
      ],
    });
    expect(pairs['chloe']).toEqual([`m-long@${LYON}`, `m-forfeit@${LYON}`]);
    expect(pairs['david']).toBeUndefined();
  });

  it('judges a typed result by its plan, not when it was typed; a started bout by its start', async () => {
    // Chloé is replaced at 12:00. m-1's result is typed at 18:00 with no start; m-2 starts late.
    const typed = bout('m-1', null, { scheduled_at: at('10:00'), ended_at: at('18:00') });
    const late = bout('m-2', '13:00', { scheduled_at: at('10:00') });
    const { chloe, david } = await pages({ bouts: [typed, late] });
    expect([chloe, david]).toEqual([[`m-1@${LYON}`], [`m-2@${LYON}`]]);
  });

  it('falls back to the roster now when a restored archive has neither time', async () => {
    const pairs = await pages({ bouts: [bout('m-1', null)] });
    expect(Object.keys(pairs).sort()).toEqual(['anna', 'david', 'nina']);
  });
});

describe('boutsFoughtBy: a member who moved', () => {
  const moved = [
    slot('s-chloe-lyon', 'chloe', LYON, { to: '12:00', position: 3 }),
    slot('s-chloe-paris', 'chloe', PARIS, { from: '12:00', position: null }),
  ];

  it('gives each bout the team she fought it for, in the order they were fought', async () => {
    const { db, answer } = read(
      {
        slots: moved,
        bouts: [bout('a-pm', '15:00'), bout('b-am', '10:00')],
        lineups: [lineup('l-1', 'b-am', LYON, 's-chloe-lyon')],
        hits: [hit('x-1', 'a-pm', [null, null], ['s-chloe-paris', 4])],
      },
      ['chloe'],
    );
    const of = (matchId: string, teamId: string, position: number | null) => ({
      matchId,
      teamId,
      tournamentId: 't-melee',
      teamName: NAMES[teamId],
      position,
    });
    expect((await answer).get('chloe')).toEqual([of('b-am', LYON, 3), of('a-pm', PARIS, null)]);
    expect(filtersFor(db.from, 'matches', 'or')[0]).toEqual([
      `red_team_id.in.(${LYON},${PARIS}),blue_team_id.in.(${LYON},${PARIS})`,
    ]);
  });

  it('lists a bout once: the team she fought for goes before a roster she was on', async () => {
    // A pad with yesterday's roster put her on for Lyon, after she moved to Paris (ruling 1183).
    const { chloe } = await pages(
      {
        slots: moved,
        bouts: [bout('m-1', '15:00', { red_team_id: PARIS, blue_team_id: LYON })],
        lineups: [lineup('l-1', 'm-1', LYON, 's-chloe-lyon')],
      },
      ['chloe'],
    );
    expect(chloe).toEqual([`m-1@${LYON}`]);
  });

  it('is hers once when two rows of hers were on one team', async () => {
    const { chloe } = await pages(
      {
        slots: [
          slot('s-1', 'chloe', LYON, { to: '12:00' }),
          slot('s-2', 'chloe', LYON, { from: '12:00' }),
        ],
        bouts: [bout('m-1', '15:00')],
        hits: [hit('x-1', 'm-1', ['s-1', 2]), hit('x-2', 'm-1', ['s-2', 2])],
      },
      ['chloe'],
    );
    expect(chloe).toEqual([`m-1@${LYON}`]);
  });
});

describe('boutsFoughtBy: the reads', () => {
  it('asks the rows of these Persons, retired ones too, then the finished bouts of their teams', async () => {
    const { db, teams } = read({ bouts: [bout('m-1', '10:00')] }, ['anna', 'anna', 'chloe']);
    // The live seats come from the same rows: Chloé left at 12:00, Anna holds hers.
    expect((await teams).liveSeats).toEqual([
      { personId: 'anna', teamId: LYON, tournamentId: 't-melee', position: 1, teamName: 'Lyon' },
    ]);
    expect(new Set(selectsFor(db.from, 'team_slots'))).toEqual(
      new Set([
        'id, person_id, team_id, tournament_id, position, created_at, retired_at, teams(name)',
      ]),
    );
    expect(filtersFor(db.from, 'team_slots', 'in')[0]).toEqual(['person_id', ['anna', 'chloe']]);
    expect(filtersFor(db.from, 'team_slots', 'is')).toEqual([]);
    expect(new Set(selectsFor(db.from, 'matches'))).toEqual(
      new Set(['id, red_team_id, blue_team_id, started_at, scheduled_at, ended_at']),
    );
    expect(filtersFor(db.from, 'matches', 'eq')[0]).toEqual(['status', 'completed']);
    expect(filtersFor(db.from, 'matches', 'or')[0]).toEqual([
      `red_team_id.in.(${LYON}),blue_team_id.in.(${LYON})`,
    ]);
  });

  it('asks the live line-ups and the live stamped hits of those bouts', async () => {
    const { db, answer } = read({ bouts: [bout('m-1', '10:00'), bout('m-2', '10:30')] }, ['anna']);
    await answer;

    expect(new Set(selectsFor(db.from, 'match_lineups'))).toEqual(
      new Set(['id, match_id, team_id, team_slot_id']),
    );
    expect(filtersFor(db.from, 'match_lineups', 'in')).toEqual([['match_id', ['m-1', 'm-2']]]);
    expect(filtersFor(db.from, 'match_lineups', 'eq')).toEqual([['voided', false]]);
    expect(new Set(selectsFor(db.from, 'exchanges'))).toEqual(
      new Set(['id, match_id, red_team_slot_id, red_position, blue_team_slot_id, blue_position']),
    );
    expect(filtersFor(db.from, 'exchanges', 'in')).toEqual([['match_id', ['m-1', 'm-2']]]);
    expect(filtersFor(db.from, 'exchanges', 'eq')).toEqual([['voided', false]]);
    expect(filtersFor(db.from, 'exchanges', 'or')).toEqual([
      ['red_position.not.is.null,blue_position.not.is.null'],
    ]);
  });

  it.each(['team_slots', 'matches', 'match_lineups', 'exchanges'])(
    'pages %s by id',
    async (table) => {
      const { db, answer } = read(
        {
          bouts: [bout('m-1', '10:00')],
          lineups: [lineup('l-1', 'm-1', LYON, null)],
          hits: [hit('x-1', 'm-1', [null, 1])],
        },
        ['anna'],
      );
      await answer;
      expect(filtersFor(db.from, table, 'order')).toEqual([['id'], ['id']]);
      expect(filtersFor(db.from, table, 'gt')).toHaveLength(1);
      expect(filtersFor(db.from, table, 'limit')).toEqual([[1000], [1000]]);
    },
  );

  it('reads the 1001st stamped hit: hers is the last one', async () => {
    const hits = Array.from({ length: 1001 }, (_, i) =>
      hit(`x-${String(i).padStart(4, '0')}`, 'm-1', i === 1000 ? ['s-chloe', 2] : ['s-anna', 1]),
    );
    const db = mockSupabase({
      team_slots: { rows: SLOTS },
      matches: { rows: [bout('m-1', '10:00')] },
      match_lineups: { rows: [] },
      exchanges: { rows: hits, maxRows: 1000 },
    } as Record<string, TableSeed>);
    const { fought } = await boutsFoughtBy(db.service as never, ['chloe']);
    expect(fought.get('chloe')?.map((b) => b.matchId)).toEqual(['m-1']);
  });

  it('counts once a bout two pieces of a long team list read', async () => {
    // One Person on 201 teams: the first and the last one meet.
    const teams = Array.from({ length: 201 }, (_, i) => `t-${String(i).padStart(3, '0')}`);
    const { anna } = await pages(
      {
        slots: teams.map((id) => slot(`s-${id}`, 'anna', id)),
        bouts: [bout('m-1', '10:00', { red_team_id: 't-000', blue_team_id: 't-200' })],
      },
      ['anna'],
    );
    expect(anna).toHaveLength(1);
  });

  it('reads no bout for a Person with no row, and no record when no bout is finished', async () => {
    const nobody = read({ bouts: [bout('m-1', '10:00')] }, ['nobody']);
    expect(await nobody.teams).toEqual({ liveSeats: [], fought: new Map() });
    expect(selectsFor(nobody.db.from, 'matches')).toEqual([]);

    const early = read({ bouts: [bout('m-1', '10:00', { status: 'paused' })] });
    expect(await early.answer).toEqual(new Map());
    expect(selectsFor(early.db.from, 'match_lineups')).toEqual([]);
    expect(selectsFor(early.db.from, 'exchanges')).toEqual([]);

    const none = read({ bouts: [] }, []);
    expect(await none.answer).toEqual(new Map());
    expect(none.db.from).not.toHaveBeenCalled();
  });

  // Ruling 1138: read as empty, her bouts would vanish, or a teammate's appear, without a word.
  it.each(['team_slots', 'matches', 'match_lineups', 'exchanges'])(
    'throws when the read of %s fails',
    async (table) => {
      const db = mockSupabase({
        team_slots: { rows: SLOTS },
        matches: { rows: [bout('m-1', '10:00')] },
        match_lineups: { rows: [] },
        exchanges: { rows: [] },
        [table]: { data: null, error: { message: 'boom' } },
      });
      await expect(boutsFoughtBy(db.service as never, ['anna'])).rejects.toThrow(PageReadFailed);
    },
  );
});
