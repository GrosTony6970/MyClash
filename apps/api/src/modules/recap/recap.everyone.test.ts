/**
 * The recap over everything somebody can do at an Event (rulings 1901, 1908, 1910, 1922): which cards a person who
 * did it all gets, that nobody gets none, what each read asks for, and what one that fails costs.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { selectsFor } from '../../common/testing/supabase-chain';
import { HER_CREW_BOUT_SELECT } from './cards-crew';
import { followed, foughtByTeam, inATeam, onDuty, taught, teamRow } from './deeds.fixtures';
import {
  fighterTables,
  fought,
  foughtNothing,
  kindsOf,
  played,
  readyOf,
  recapWorld,
} from './fighter.fixtures';
import { HER_BOUT_SELECT } from './fighter-reads';

const reported = vi.hoisted(() => vi.fn());
vi.mock('../../common/observability/sentry', () => ({ captureApiException: reported }));

beforeEach(() => {
  reported.mockClear();
  quietFailedCalls();
});

type Tables = ReturnType<typeof fighterTables>;

function everything(tables: Tables): void {
  inATeam(tables);
  onDuty(tables);
  followed(tables);
  taught(tables);
}

describe('the person who did everything', () => {
  it('gets the first four cards of the table, and the cover says it all', async () => {
    const answer = await recapWorld(everything).recapOf();
    expect(kindsOf(answer)).toEqual(['places', 'bestWin', 'crew', 'taught']);
    expect(readyOf(answer).did).toEqual({
      bouts: 3,
      weapons: ['Longsword', 'Sabre'],
      crewBouts: 1,
      followed: 1,
      taught: 1,
    });
    expect(reported).not.toHaveBeenCalled();
  });

  it('no opponent and no Fighter of a bout she refereed is in the answer, by name or by id', async () => {
    const answer = await recapWorld(everything, { whole: true }).recapOf();
    expect(JSON.stringify(answer)).not.toMatch(/opponents of|marc|petit|0pp0/i);
  });
});

describe('every person who is ready has a card', () => {
  /** One bout lost, of the Pool, with no point scored. */
  const lostOne = (tables: Tables) => {
    tables.registrations.rows.push(...fighterTables().registrations.rows);
    tables.matches.rows.push(played(fought('m-pool', [0, 5])));
  };
  const lostWithTeam = (tables: Tables, team = teamRow()) =>
    inATeam(tables, [foughtByTeam('m-team', [0, 5])], team);

  const DEEDS = {
    fought: lostOne,
    refereed: (tables: Tables) => onDuty(tables),
    followed: (tables: Tables) => followed(tables),
    taught: (tables: Tables) => taught(tables),
  };
  const names = Object.keys(DEEDS) as (keyof typeof DEEDS)[];
  // Every way to have done one, two, three or four of them.
  const combinations = Array.from({ length: 2 ** names.length - 1 }, (_, n) =>
    names.filter((_name, bit) => ((n + 1) >> bit) % 2 === 1),
  );

  const kindsAfter = async (...deeds: ((tables: Tables) => void)[]) =>
    kindsOf(
      await recapWorld((tables) => {
        foughtNothing(tables);
        for (const deed of deeds) deed(tables);
      }).recapOf(),
    );

  it('walks fifteen combinations', () => expect(combinations).toHaveLength(15));

  it.each(combinations.map((deeds) => [deeds.join(', '), deeds] as const))(
    '%s',
    async (_, deeds) => {
      const kinds = await kindsAfter(...deeds.map((deed) => DEEDS[deed]));
      expect(kinds.length).toBeGreaterThan(0);
      const own = { fought: 'places', refereed: 'crew', followed: 'workshops', taught: 'taught' };
      expect(kinds).toEqual(expect.arrayContaining(deeds.map((deed) => own[deed])));
    },
  );

  it('a disqualified Fighter with one lost bout', async () => {
    const kinds = await kindsAfter(lostOne, (tables) => {
      tables.registrations.rows[0]!.status = 'disqualified';
    });
    expect(kinds).toEqual(['peopleMet']);
  });

  it('a member of a team that lost its one bout; of a disqualified one', async () => {
    expect(await kindsAfter((tables) => lostWithTeam(tables))).toEqual(['places', 'teammates']);
    const out = teamRow({ out_status: 'disqualified' });
    expect(await kindsAfter((tables) => lostWithTeam(tables, out))).toEqual(['teammates']);
  });

  it('one who left a disqualified team that won nothing, and where no Slot holds anybody today', async () => {
    const emptied = teamRow({ out_status: 'disqualified', team_slots: [] });
    const kinds = await kindsAfter((tables) => {
      lostWithTeam(tables, emptied);
      tables.team_slots.rows[0]!.retired_at = '2026-12-26T18:00:00Z';
    });
    expect(kinds).toEqual(['teammates']);
  });
});

describe('the reads', () => {
  it('ask for these columns', async () => {
    const { db, recapOf } = recapWorld(everything);
    await recapOf();
    const asked = (table: keyof Tables) => selectsFor(db.from, table);
    expect(asked('teams')).toContain(
      'id, name, out_status, tournaments(id, name, weapon, status, events(id, status, event_kind))',
    );
    expect(asked('matches')).toEqual(
      expect.arrayContaining([HER_BOUT_SELECT, HER_CREW_BOUT_SELECT]),
    );
    expect(HER_CREW_BOUT_SELECT).toBe(
      'id, pool_id, lice_id, status, started_at, scheduled_at, ended_at, back_in_play_at, end_reason, ' +
        'red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
        'phases(type, config_json, tournaments(id, weapon, status, events(id, status, event_kind))), ' +
        'bracket_slots(round, position)',
    );
    expect(asked('registrations')).toContain('id, person_id');
    expect(asked('workshops')).toContain(
      'id, title, workshop_instructors(id, global_person_id, display_name)',
    );
    expect(asked('workshop_enrollments')).toContain(
      'id, user_id, workshop_session_id, checked_in_at, check_in_source',
    );
  });

  it('ask nothing of what she did not do', async () => {
    const { db, recapOf } = recapWorld((tables) => {
      foughtNothing(tables);
      onDuty(tables);
    });
    await recapOf();
    expect(selectsFor(db.from, 'matches')).not.toContain(HER_BOUT_SELECT);
    expect(db.from.mock.calls.flat()).not.toContain('workshops');
  });
});

describe('a read that fails', () => {
  const alone = (deed: (tables: Tables) => void) =>
    recapWorld((tables) => {
      foughtNothing(tables);
      deed(tables);
    });

  it('of the ranking of her team: there is no recap', async () => {
    const { placements, recapOf } = alone(inATeam);
    placements.of.mockRejectedValue(new Error('not ranked'));
    await expect(recapOf()).rejects.toThrow('not ranked');
  });

  it.each([
    [
      'the people of her team: not that card',
      inATeam,
      'teams',
      'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))',
      ['places', 'bestWin'],
    ],
    [
      'the Exchanges of her team’s win: no line',
      inATeam,
      'exchanges',
      'id, match_id, sequence, type, occurred_at, clock_time_ms, first_striker_color, first_strike_value, afterblow_value, voided, corrected_exchange_id',
      ['places', 'bestWin', 'teammates'],
    ],
    ['the Fighters she refereed: no thanks', onDuty, 'registrations', 'id, person_id', ['crew']],
    [
      'the seats: how many were there is not said',
      followed,
      'workshop_enrollments',
      'id, user_id, workshop_session_id, checked_in_at, check_in_source',
      ['workshops'],
    ],
    [
      'the ticks of the others’ seats: how many were there is not said',
      followed,
      'workshop_enrollments',
      'id, workshop_session_id',
      ['workshops'],
      // The first two are of her own seats: for her part, then for her cards.
      3,
    ],
    [
      'the instructors who hide: nobody is named by guess',
      followed,
      'global_persons',
      'id',
      ['practice'],
      // The first two are the pages of who she is.
      3,
    ],
    [
      'the titles: how long she practised stays',
      followed,
      'workshops',
      'id, title, workshop_instructors(id, global_person_id, display_name)',
      ['practice'],
    ],
  ] as const)(
    'of %s; it is reported once',
    async (_, deed, table, columns, kinds, nth?: number) => {
      const { db, recapOf } = alone((tables) => deed(tables));
      const made = failCall(db.from, { table, verb: 'select', columns, nth });
      expect(kindsOf(await recapOf())).toEqual(kinds);
      expect(made()).toBe(true);
      expect(reported).toHaveBeenCalledTimes(1);
      expect(reported.mock.calls[0]![1]).toEqual({ door: 'me/events/recap' });
    },
  );

  const crewFails = (db: ReturnType<typeof recapWorld>['db']) =>
    failCall(db.from, { table: 'matches', verb: 'select', columns: HER_CREW_BOUT_SELECT });

  it('of the only card there is: a fault, never a recap with no card', async () => {
    const { db, recapOf } = alone(onDuty);
    const made = crewFails(db);
    await expect(recapOf()).rejects.toThrow('the cards of a recap: none could be made');
    expect(made()).toBe(true);
    // The read that failed is named; the filter reports the fault itself.
    expect(reported).toHaveBeenCalledTimes(1);
    expect(String(reported.mock.calls[0]![0])).toContain('the read of matches');
  });

  it('of one deed of two: the cards of the other stay', async () => {
    const { db, recapOf } = alone((tables) => {
      onDuty(tables);
      followed(tables);
    });
    const made = crewFails(db);
    expect(kindsOf(await recapOf())).toEqual(['workshops', 'practice']);
    expect(made()).toBe(true);
  });

  it('of the bouts her team fought: a fault, as for a Fighter’s own', async () => {
    const { db, recapOf } = alone(inATeam);
    const made = failCall(db.from, { table: 'matches', verb: 'select', columns: HER_BOUT_SELECT });
    // The first is of her own entries, and she has none: this one is her team's.
    await expect(recapOf()).rejects.toThrow(lostOf('the read of matches'));
    expect(made()).toBe(true);
  });
});
