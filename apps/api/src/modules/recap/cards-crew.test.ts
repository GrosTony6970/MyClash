/**
 * The cards of the crew (rulings 1901, 1923, 1926): the bouts, the time at the piste, the finals and the Fighters.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { SupabaseRow } from '../../common/testing/supabase-chain';
import { crewCardOf, type HerCrewBoutRow, medalBoutsOf, timeAtPisteOf } from './cards-crew';
import { inATeam, onDuty, refereed, TEAM_OPEN } from './deeds.fixtures';
import {
  cardOf,
  type fighterTables,
  foughtNothing,
  inBracket,
  readyOf,
  recapWorld,
} from './fighter.fixtures';
import { dutyRow, tournament } from './recap.fixtures';

type Tables = ReturnType<typeof fighterTables>;

beforeEach(() => quietFailedCalls());

/** Léa in the crew, and nothing else. */
const crewWorld = (change: (tables: Tables) => void) =>
  recapWorld((tables) => {
    foughtNothing(tables);
    change(tables);
  });
const crewOf = async (change: (tables: Tables) => void) =>
  cardOf(await crewWorld(change).recapOf(), 'crew');

const bout = (id: string, over: SupabaseRow = {}) =>
  refereed(id, over) as unknown as HerCrewBoutRow;
const inRole = (role: string | null, ...ids: string[]) =>
  ids.map((id) => ({ bout: bout(id), role }));

describe('the bouts of the crew (ruling 1926)', () => {
  it('at the table only, on the piste only, and both; a role of the organiser’s is the piste’s', () => {
    const table = inRole('arbitre_table', 'm-1', 'm-2');
    const piste = [...inRole('arbitre_declarant', 'm-3'), ...inRole('video', 'm-4')];
    const numbers = { kind: 'crew', pistes: 1 };
    expect(crewCardOf(table)).toEqual({ ...numbers, table: 2, piste: 0, bouts: 2 });
    expect(crewCardOf(piste)).toEqual({ ...numbers, table: 0, piste: 2, bouts: 2 });
    expect(crewCardOf([...table, ...piste])).toEqual({ ...numbers, table: 2, piste: 2, bouts: 4 });
    expect(crewCardOf([])).toBeUndefined();
  });

  it('a duty with no role is the piste’s', () => {
    expect(crewCardOf(inRole(null, 'm-1'))).toMatchObject({ table: 0, piste: 1 });
  });

  it('two roles on one bout: one bout', () => {
    const twice = [...inRole('arbitre_table', 'm-1'), ...inRole('arbitre_declarant', 'm-1')];
    expect(crewCardOf(twice)).toMatchObject({ table: 1, piste: 1, bouts: 1 });
    const both = [...inRole('arbitre_declarant', 'm-1'), ...inRole('video', 'm-1')];
    expect(crewCardOf(both)).toMatchObject({ table: 0, piste: 1, bouts: 1 });
  });

  it('counts the pistes, and a bout with none is on no piste', () => {
    const on = (id: string, lice_id: string | null) => ({
      bout: bout(id, { lice_id }),
      role: null,
    });
    const card = crewCardOf([
      on('m-1', 'l-1'),
      on('m-2', 'l-2'),
      on('m-3', 'l-1'),
      on('m-4', null),
    ]);
    expect(card).toMatchObject({ bouts: 4, pistes: 2 });
  });

  it('a duty on a whole Pool, with one bout given to somebody else: that one is not hers', async () => {
    const { recapOf } = crewWorld((tables) => {
      onDuty(tables, [refereed('m-1'), refereed('m-2'), refereed('m-3')]);
      const role = 'arbitre_declarant';
      tables.referee_assignments.rows = [
        dutyRow('d-pool', 'gp-lea', {
          scope_type: 'pool',
          pool_id: 'pool-1',
          match_id: null,
          role,
        }),
        dutyRow('d-anna', 'gp-anna', { match_id: 'm-2', role }),
      ];
    });
    const answer = await recapOf();
    expect(cardOf(answer, 'crew')).toMatchObject({ piste: 2, bouts: 2 });
    expect(readyOf(answer).did.crewBouts).toBe(2);
    // Two bouts, two Fighters in each.
    expect(cardOf(answer, 'thankYou')).toEqual({ kind: 'thankYou', fighters: 4 });
  });

  it.each([
    ['voided', { status: 'voided' }],
    ['given up before its Start', { started_at: null, end_reason: 'forfeit' }],
    [
      'of a hidden Tournament',
      { phases: { type: 'pool', config_json: {}, tournaments: tournament('t-x', 'draft') } },
    ],
  ])('a bout %s is not counted', async (_, over) => {
    const card = await crewOf((tables) => onDuty(tables, [refereed('m-1'), refereed('m-2', over)]));
    expect(card).toMatchObject({ bouts: 1 });
  });
});

describe('the time at the piste (ruling 1923)', () => {
  const from = (id: string, start: string | null, end: string | null) =>
    bout(id, {
      started_at: start && `2026-12-26T${start}:00Z`,
      ended_at: end && `2026-12-26T${end}:00Z`,
    });
  const minutesOf = (...bouts: HerCrewBoutRow[]) => {
    const ms = timeAtPisteOf(bouts)?.ms;
    return ms === undefined ? undefined : ms / 60_000;
  };

  it('counts an overlap once: 10:00 to 10:20 and 10:10 to 10:30 are 30 minutes', () => {
    const [one, two] = [from('m-1', '10:00', '10:20'), from('m-2', '10:10', '10:30')];
    expect(minutesOf(two, one)).toBe(30);
    expect(minutesOf(one, two, from('m-3', '10:05', '10:15'))).toBe(30);
    expect(minutesOf(one, two, from('m-4', '12:00', '12:10'))).toBe(40);
  });

  it('a bout left open for 14 hours adds nothing, one of two hours counts', () => {
    expect(minutesOf(from('m-1', '08:00', '22:00'))).toBeUndefined();
    expect(minutesOf(from('m-1', '08:00', '22:00'), from('m-2', '10:00', '10:40'))).toBe(40);
    expect(minutesOf(from('m-1', '08:00', '10:00'))).toBe(120);
    expect(minutesOf(from('m-1', '08:00', '10:01'))).toBeUndefined();
  });

  it('29 minutes give no card, 30 do', () => {
    expect(minutesOf(from('m-1', '10:00', '10:29'))).toBeUndefined();
    expect(minutesOf(from('m-1', '10:00', '10:30'))).toBe(30);
  });

  it('a bout with no start or no end adds nothing', () => {
    const half = [from('m-1', null, '10:40'), from('m-2', '10:00', null)];
    expect(minutesOf(...half)).toBeUndefined();
    expect(minutesOf(...half, from('m-3', '11:00', '11:35'))).toBe(35);
  });

  describe('a bout whose end was written again later', () => {
    // Fought from 10:00 to 10:10. The result was put by hand, or the bout reopened, at 11:30.
    const again = (over: SupabaseRow) => ({ ...from('m-again', '10:00', '11:30'), ...over });
    const reopened = { back_in_play_at: '2026-12-26T11:28:00Z' };

    it.each([
      ['put by hand', { end_reason: 'override' }],
      ['given up after its Start', { end_reason: 'forfeit' }],
      ['ended by a black card', { end_reason: 'black_card' }],
      ['reopened', reopened],
    ])('%s: it adds no time, and reaches no 30 minutes', (_, over) => {
      const [short, long] = [from('m-1', '14:00', '14:29'), from('m-2', '14:00', '14:40')];
      expect(minutesOf(again(over))).toBeUndefined();
      expect(minutesOf(again(over), short)).toBeUndefined();
      expect(minutesOf(again(over), long)).toBe(40);
    });

    it('it is counted among the bouts, and its Fighters thank her', async () => {
      const long = { ended_at: '2026-12-26T09:40:00Z' };
      const later = { started_at: '2026-12-26T12:00:00Z', ended_at: '2026-12-26T12:40:00Z' };
      const answer = await crewWorld((tables) =>
        onDuty(tables, [refereed('m-1', long), refereed('m-2', { ...later, ...reopened })]),
      ).recapOf();
      expect(cardOf(answer, 'crew')?.bouts).toBe(2);
      expect(cardOf(answer, 'thankYou')?.fighters).toBe(4);
      expect(cardOf(answer, 'timeAtPiste')?.ms).toBe(40 * 60_000);
    });
  });

  it('is said of the table too', async () => {
    const long = refereed('m-1', { ended_at: '2026-12-26T10:00:00Z' });
    const answer = await crewWorld((tables) => onDuty(tables, [long], 'arbitre_table')).recapOf();
    expect(cardOf(answer, 'timeAtPiste')).toEqual({ kind: 'timeAtPiste', ms: 3_600_000 });
    expect(cardOf(answer, 'thankYou')).toEqual({ kind: 'thankYou', fighters: 2 });
  });
});

describe('the finals', () => {
  const inPhase = (id: string, over: ReturnType<typeof inBracket>, start = '15:00', position = 1) =>
    bout(id, {
      phases: {
        ...over.phases,
        tournaments: { ...tournament('t-1', 'completed'), weapon: 'Sabre' },
      },
      bracket_slots: { ...over.bracket_slots, position },
      started_at: `2026-12-26T${start}:00Z`,
    });

  it('a grand final is one; the winners’ final of that bracket is not', () => {
    const gold = { bracketSize: 8, wbRounds: 3, lbRounds: 4, secondChanceTarget: 'gold' };
    const round = (n: number) => inPhase(`m-${n}`, inBracket(n, gold, 'double_elim'));
    expect(medalBoutsOf([round(3)])).toBeUndefined();
    expect(medalBoutsOf([round(3), round(8)])).toEqual({
      kind: 'medalBouts',
      bouts: [{ medal: 'final', weapon: 'Sabre', at: '2026-12-26T15:00:00Z' }],
    });
  });

  it('the bout for third place and the final, by the clock; a semi-final is none', () => {
    const [final, third, semi] = [
      inPhase('m-1', inBracket(3), '16:00'),
      inPhase('m-2', inBracket(3), '15:30', 2),
      inPhase('m-3', inBracket(2)),
    ];
    expect(medalBoutsOf([final, semi, third])?.bouts.map(({ medal }) => medal)).toEqual([
      'third',
      'final',
    ]);
  });

  it('a Pool bout is none', () => expect(medalBoutsOf([bout('m-1')])).toBeUndefined());

  it('is read with the bout', async () => {
    const final = refereed('m-1', {
      phases: { type: 'single_elim', config_json: { bracketSize: 8 }, tournaments: TEAM_OPEN },
      bracket_slots: { round: 3, position: 1 },
    });
    const answer = await crewWorld((tables) => onDuty(tables, [final])).recapOf();
    expect(cardOf(answer, 'medalBouts')).toEqual({
      kind: 'medalBouts',
      bouts: [{ medal: 'final', weapon: 'Sabre', at: '2026-12-26T09:00:00Z' }],
    });
  });
});

describe('the Fighters who thank the crew', () => {
  const fightersOf = async (change: (tables: Tables) => void) =>
    cardOf(await crewWorld(change).recapOf(), 'thankYou')?.fighters;

  it('a person in two bouts counts once', async () => {
    const fighters = await fightersOf((tables) => {
      onDuty(tables, [refereed('m-1'), refereed('m-2')]);
      const same = tables.registrations.rows.filter(({ id }) => String(id).startsWith('0pp0-red'));
      for (const row of same) row.person_id = '0pp0-p-same';
    });
    expect(fighters).toBe(3);
  });

  it('of a bout of teams: the people who hold a number now, on both sides', async () => {
    const fighters = await fightersOf((tables) => {
      inATeam(tables, []);
      tables.team_slots.rows = [];
      const sides = { red_registration_id: null, blue_registration_id: null };
      const teams = { red_team_id: 'team-rives', blue_team_id: '0pp0-team' };
      onDuty(tables, [refereed('m-1', { ...sides, ...teams })]);
    });
    // Léa, Tom and Zoé, and Marc: not the Reserve, not Hugo who left, not the empty Slot.
    expect(fighters).toBe(4);
  });
});
