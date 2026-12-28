/**
 * The recap of a Fighter: what each read asks for, what a read that fails costs, and that no opponent can be found
 * in the answer. Who gets one: `recap.controller.test.ts`. The rules of the cards: `cards-fighter.test.ts`.
 */
import { HttpException } from '@nestjs/common';
import type { RecapAnswer, RecapCard } from '@myclash/types/recap';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { selectsFor } from '../../common/testing/supabase-chain';
import { databaseFailed } from '../../common/database-failed';
import {
  type fighterTables,
  fought,
  longswordAt,
  readyOf,
  recapWorld as world,
  registration,
} from './fighter.fixtures';
import { HER_BOUT_SELECT } from './fighter-reads';
import { boutRow, eventRow, tournament } from './recap.fixtures';

const reported = vi.hoisted(() => vi.fn());
vi.mock('../../common/observability/sentry', () => ({ captureApiException: reported }));

beforeEach(() => {
  reported.mockClear();
  quietFailedCalls();
});

type Tables = ReturnType<typeof fighterTables>;

const cardOf = <Kind extends RecapCard['kind']>(answer: RecapAnswer, kind: Kind) =>
  readyOf(answer).cards.find(
    (card): card is Extract<RecapCard, { kind: Kind }> => card.kind === kind,
  );
const kindsOf = (answer: RecapAnswer) => readyOf(answer).cards.map(({ kind }) => kind);

describe('the recap of a Fighter', () => {
  it('says the Event, the person, what she did, and her cards', async () => {
    const answer = await world().recapOf();
    expect(answer).toMatchObject({
      ready: true,
      event: {
        name: 'Open des Deux Rives',
        startDate: '2026-12-26',
        endDate: '2026-12-27',
        timezone: 'Europe/Paris',
      },
      person: {
        givenName: 'Léa',
        familyName: 'Fontaine',
        club: 'Salle des Deux Rives',
        photoUrl: '/storage/v1/lea.webp',
      },
      did: { bouts: 2, weapons: ['Longsword'] },
    });
    expect(kindsOf(answer)).toEqual(['places', 'bestWin', 'points', 'peopleMet']);
    expect(cardOf(answer, 'places')?.best).toMatchObject({
      place: 12,
      of: 42,
      reached: { token: 'QF', pool: null },
    });
    const bestWin = cardOf(answer, 'bestWin');
    expect(bestWin).toMatchObject({ hers: 3, other: 1, stage: { token: null, pool: 'Pool 3' } });
    // The fourth Exchange is voided: it is in no line and in no sum.
    expect(bestWin?.line?.exchanges.map(({ sequence }) => sequence)).toEqual([1, 2, 3]);
    expect(cardOf(answer, 'points')).toMatchObject({ points: 3, bouts: 2, fastestMs: 4_000 });
    expect(cardOf(answer, 'peopleMet')).toMatchObject({ opponents: 1, firstTime: 1 });
    expect(reported).not.toHaveBeenCalled();
  });

  it('asks for these columns', async () => {
    const { db, recapOf } = world((tables) => earlierMeeting(tables));
    await recapOf();
    const asked = (table: keyof Tables) => selectsFor(db.from, table);
    expect(asked('events')).toContain('id, name, start_date, end_date, timezone');
    expect(asked('persons')).toContain(
      'id, given_name, family_name, clubs(name), global_persons(photo_url)',
    );
    expect(asked('registrations')).toEqual(
      expect.arrayContaining([
        'id, status, tournaments(id, name, weapon, status, events(id, status, event_kind))',
        'id, persons(id, global_person_id, clubs(name))',
        'id, persons!inner(global_person_id), tournaments(id, status, events(id, status, event_kind, start_date))',
      ]),
    );
    expect(asked('matches')).toContain(HER_BOUT_SELECT);
    expect(HER_BOUT_SELECT).toBe(
      'id, red_registration_id, blue_registration_id, winner_registration_id, started_at, scheduled_at, end_reason, ' +
        'red_score, blue_score, match_number_label, red_round_wins, blue_round_wins, current_round, ' +
        'phases(type, config_json), pools(name), bracket_slots(round, position), swiss_rounds(round_number), ' +
        'match_rules(ruleset_code, ruleset_version, ruleset_config, scoring_config_json)',
    );
    expect(asked('exchanges')).toContain(
      'id, match_id, sequence, type, occurred_at, clock_time_ms, first_striker_color, first_strike_value, afterblow_value',
    );
    expect(asked('match_penalties')).toContain(
      'id, registration_id, sequence, occurred_at, score_delta',
    );
  });

  it.each([
    ['its Tournament', 'completed', 'running'],
    ['the Event', 'running', 'completed'],
  ])(
    'asks the kept ranking, and says that it is over: %s is completed',
    async (_, its, ofEvent) => {
      const { placements, recapOf } = world((tables) => {
        const event = eventRow({ status: ofEvent });
        tables.events.rows[0]!.status = ofEvent;
        tables.registrations.rows[0]!.tournaments = longswordAt(event, 't-longsword', its);
      });
      await recapOf();
      expect(placements.of.mock.calls).toEqual([['t-longsword', true]]);
    },
  );

  it('asks no ranking of a Tournament she was disqualified from; her other cards stay', async () => {
    const { placements, recapOf } = world((tables) => {
      tables.registrations.rows[0]!.status = 'disqualified';
    });
    expect(kindsOf(await recapOf())).toEqual(['bestWin', 'points', 'peopleMet']);
    expect(placements.of).not.toHaveBeenCalled();
  });

  it('prices each bout with the engine that its own copy names', async () => {
    const { rulesets, recapOf } = world();
    await recapOf();
    expect(new Set(rulesets.resolve.mock.calls.map((args) => JSON.stringify(args)))).toEqual(
      new Set(['["TF_v1","1.1.0"]']),
    );
  });

  it('a voided card is not in the line', async () => {
    const given = (id: string, voided: boolean) => ({
      id,
      match_id: 'm-pool',
      registration_id: '0pp0-entry',
      sequence: id === 'c-1' ? 5 : 6,
      occurred_at: '2026-12-26T09:05:00Z',
      score_delta: -1,
      voided,
    });
    const { recapOf } = world((tables) => {
      tables.match_penalties.rows = [given('c-1', false), given('c-2', true)];
    });
    expect(cardOf(await recapOf(), 'bestWin')?.line?.penalties).toEqual([
      { sequence: 5, occurredAt: '2026-12-26T09:05:00Z', side: 'blue', scoreDelta: -1 },
    ]);
  });

  it('a hidden Tournament is in no card', async () => {
    const { placements, recapOf } = world((tables) => {
      const draft = longswordAt(eventRow(), 't-draft', 'draft');
      tables.registrations.rows.push(registration('r-draft', 'p-lea', 'gp-lea', draft));
      tables.matches.rows.push({
        ...tables.matches.rows[0]!,
        ...fought('m-draft', [5, 0], { red_registration_id: 'r-draft' }),
        winner_registration_id: 'r-draft',
      });
    });
    const answer = await recapOf();
    expect(readyOf(answer).did.bouts).toBe(2);
    expect(cardOf(answer, 'places')?.others).toEqual([]);
    expect(cardOf(answer, 'bestWin')?.hers).toBe(3);
    expect(placements.of).toHaveBeenCalledTimes(1);
  });
});

/** Léa and Marc Petit met at an Event in the spring, under other ids of the roster. */
function earlierMeeting(
  tables: Tables,
  event = eventRow({ id: 'e-spring', start_date: '2026-04-11' }),
) {
  const of = longswordAt(event, 't-spring');
  tables.registrations.rows.push(
    registration('r-spring', 'p-lea-spring', 'gp-lea', of),
    registration('0pp0-spring', '0pp0-person-spring', '0pp0-profile', of),
  );
  tables.matches.rows.push({
    ...boutRow('m-spring', tournament('t-spring', 'completed'), {
      red: '0pp0-spring',
      blue: 'r-spring',
    }),
  });
  return tables;
}

describe('for the first time on MyClash', () => {
  const firstTime = async (change: (tables: Tables) => void) =>
    cardOf(await world(change).recapOf(), 'peopleMet')?.firstTime;

  it('not when they met at a public Event that began earlier', async () => {
    expect(await firstTime((tables) => earlierMeeting(tables))).toBeNull();
  });

  it.each([
    ['a test Event', { event_kind: 'test' }],
    ['an Event that began later', { start_date: '2027-02-06' }],
    ['an Event that began the same day', { start_date: '2026-12-26' }],
  ])('%s does not count', async (_, over) => {
    const event = eventRow({ id: 'e-spring', start_date: '2026-04-11', ...over });
    expect(await firstTime((tables) => earlierMeeting(tables, event))).toBe(1);
  });

  it('a forfeit given before the Start is no meeting', async () => {
    const given = { started_at: null, end_reason: 'forfeit' };
    expect(
      await firstTime((tables) =>
        Object.assign(earlierMeeting(tables).matches.rows.at(-1)!, given),
      ),
    ).toBe(1);
  });

  it('nobody asks when it cannot be said: an opponent has no profile', async () => {
    const { db, recapOf } = world((tables) => {
      const [hers] = tables.registrations.rows;
      const noProfile = registration('0pp0-entry', '0pp0-person', null, longswordAt());
      tables.registrations.rows = [hers!, noProfile];
    });
    expect(cardOf(await recapOf(), 'peopleMet')).toMatchObject({ opponents: 1, firstTime: null });
    const past = selectsFor(db.from, 'registrations').filter((select) => select.includes('!inner'));
    expect(past).toEqual([]);
  });
});

describe('a read that fails', () => {
  it('of the places: there is no recap, and the fault goes to the page', async () => {
    const { placements, recapOf } = world();
    const fault = () => databaseFailed('the read of phases', { code: '08006' });
    placements.of.mockImplementation(async () => Promise.reject(fault()));
    const error = await recapOf().catch((reason: unknown) => reason);
    expect(error).toMatchObject({ message: lostOf('the read of phases') });
    // Not one of ours to answer: the filter makes it a 500.
    expect(error).not.toBeInstanceOf(HttpException);
  });

  it.each([
    [
      'the Exchanges: no points, and no line',
      'exchanges',
      'id, match_id, sequence, type, occurred_at, clock_time_ms, first_striker_color, first_strike_value, afterblow_value',
      ['places', 'bestWin', 'peopleMet'],
    ],
    [
      'the cards given: no line',
      'match_penalties',
      'id, registration_id, sequence, occurred_at, score_delta',
      ['places', 'bestWin', 'points', 'peopleMet'],
    ],
    [
      'the people: not that card',
      'registrations',
      'id, persons(id, global_person_id, clubs(name))',
      ['places', 'bestWin', 'points'],
    ],
  ] as const)('of %s; it is reported', async (_, table, columns, kinds) => {
    const { db, recapOf } = world();
    const made = failCall(db.from, { table, verb: 'select', columns });
    const answer = await recapOf();
    expect(made()).toBe(true);
    expect(kindsOf(answer)).toEqual(kinds);
    if (table !== 'registrations') expect(cardOf(answer, 'bestWin')?.line).toBeNull();
    expect(reported).toHaveBeenCalledTimes(1);
    const [error, context] = reported.mock.calls[0] as [Error, unknown];
    expect(error.message).toContain(`the read of ${table}`);
    expect(context).toEqual({ door: 'me/events/recap' });
  });

  it('of a ruleset: no points and no line, and the rest is said', async () => {
    const { rulesets, recapOf } = world();
    rulesets.resolve.mockRejectedValue(new Error('not read'));
    expect(kindsOf(await recapOf())).toEqual(['places', 'bestWin', 'peopleMet']);
    expect(reported).toHaveBeenCalledTimes(1);
  });
});

describe('an opponent', () => {
  it('is found nowhere in the answer, by name or by id (rulings 1902, 1917)', async () => {
    const card = {
      id: '0pp0-card',
      match_id: 'm-pool',
      registration_id: '0pp0-entry',
      sequence: 5,
      occurred_at: '2026-12-26T09:05:00Z',
      score_delta: -1,
      voided: false,
    };
    const { recapOf } = world((tables) => (tables.match_penalties.rows = [card]), { whole: true });
    const answer = await recapOf();
    // Marc is in it, as a number.
    expect(cardOf(answer, 'peopleMet')?.opponents).toBe(1);
    expect(cardOf(answer, 'bestWin')?.line?.penalties).toHaveLength(1);
    expect(JSON.stringify(answer)).not.toMatch(/marc|petit|0pp0/i);
  });
});
