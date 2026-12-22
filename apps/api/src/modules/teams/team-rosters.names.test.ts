/**
 * How a refused list of teams calls a team (`TeamRostersService`): by the name it has, as nothing is
 * written, though the list gives it another one. The answer of a save and its audit line have the new
 * name (`team-rosters.save.test.ts`).
 */
import { describe, expect, it } from 'vitest';
import { filtersFor } from '../../common/testing/supabase-chain';
import {
  BROKEN,
  changed,
  checking,
  FROM_ONE_CLUB,
  people,
  refusalOf,
  SHOWN,
  WORLD,
} from './team-rosters.fixtures';
import type { StoredTeamToSave } from './team-rosters.types';
import {
  bout,
  LYON,
  NANTES,
  P,
  PARIS,
  rosterRead,
  setup,
  shown,
  T,
  USER,
  type World,
} from './teams.members.composition.fixtures';

/** Lyon and Paris swap their names, and Lyon's part of the list is refused: it is still called Lyon. */
describe('a refusal calls a stored team by the name it has', () => {
  const BIG = { size: 4, name: 'Paris' };
  const cases: Array<[string, World, StoredTeamToSave, string]> = [
    [
      'the roster changed',
      WORLD,
      changed(WORLD, LYON, people(['anna']), { name: 'Paris', expected: rosterRead(WORLD, PARIS) }),
      'team_changed',
    ],
    [
      'a seat above the size',
      WORLD,
      changed(WORLD, LYON, people(['anna', 'ben']), { name: 'Paris', size: 1 }),
      'team_seat_above_size',
    ],
    [
      'a person on another team',
      { teams: [...WORLD.teams, { id: NANTES, size: 3, seats: ['david'] }] },
      changed(WORLD, LYON, people(['david']), { name: 'Paris' }),
      'team_member_elsewhere',
    ],
    [
      'a person gone',
      { ...WORLD, people: { eva: { event_id: 'another-event' } } },
      changed(WORLD, LYON, people(['eva']), { name: 'Paris' }),
      'team_member_gone',
    ],
    [
      'a Match running',
      { ...WORLD, matches: [bout(LYON, 'running')] },
      changed(WORLD, LYON, people(['anna']), { name: 'Paris' }),
      'team_bout_running',
    ],
    [
      'the size locked',
      { ...WORLD, matches: [{ ...bout(LYON, 'completed'), started_at: 'x', end_reason: null }] },
      changed(WORLD, LYON, people(['anna']), BIG),
      'team_size_locked',
    ],
    [
      'an acceptance alone with no roster read',
      BROKEN,
      { teamId: LYON, name: 'Paris', accept: [SHOWN] },
      'team_changed',
    ],
    [
      'an acceptance alone of another finding',
      BROKEN,
      {
        teamId: LYON,
        name: 'Paris',
        expected: rosterRead(BROKEN, LYON),
        accept: [shown('club_same', { best: 1, min: 3 })],
      },
      'team_finding_changed',
    ],
  ];

  it.each(cases)('%s', async (_, world, lyon, code) => {
    const refusal = await checking(world, [{ teamId: PARIS, name: 'Lyon' }, lyon]);
    expect(refusal).toMatchObject({ code, params: { team: 'Lyon' } });
  });

  it('a Team rule broken', async () => {
    const world = { ...WORLD, tournament: { team_rules: [FROM_ONE_CLUB] } };
    const lyon = changed(world, LYON, people(['anna', 'ben', 'hugo']), { name: 'Paris' });
    expect(await checking(world, [{ teamId: PARIS, name: 'Lyon' }, lyon])).toMatchObject({
      code: 'team_composition',
      teams: [{ team: 'Lyon' }],
    });
  });
});

/** The database's own refusal, after the check passed. */
describe('refused by the database', () => {
  it('a person who lands on a team the list only renames: that team is the other one', async () => {
    const world = setup(WORLD);
    const list = [
      { teamId: PARIS, name: 'Paris Lions' },
      changed(WORLD, LYON, people(['anna', 'david'])),
    ];
    // Another organiser gives David a seat on Paris while the list is judged.
    const check = world.rosters.check.bind(world.rosters);
    world.rosters.check = async (...args) => {
      const checked = await check(...args);
      const slots = world.tables.teams[1]!['team_slots'] as Array<Record<string, unknown>>;
      slots.push({ ...slots[0]!, id: 'slot-david', person_id: P.david, position: 3 });
      return checked;
    };
    const refusal = await refusalOf(world.rosters.save(T, list, USER));
    expect(refusal).toMatchObject({ code: 'team_member_elsewhere' });
    expect(refusal!['params']).toEqual({ personName: 'david Test', teamName: 'Paris' });
  });

  // The function's own check passed, and the unique index met the row: one read finds whose it is.
  it('the same, caught by the index: that team is named too', async () => {
    const error = { code: '23505', message: '"team_slots_one_team_per_person"' } as never;
    const seated = [
      {
        id: 'slot-david',
        tournament_id: T,
        team_id: PARIS,
        person_id: P.david,
        retired_at: null,
        teams: { name: 'Paris' },
      },
    ];
    const world = setup({ ...WORLD, seated, rpc: { save_teams: () => ({ data: null, error }) } });
    const list = [
      { teamId: PARIS, name: 'Paris Lions' },
      changed(WORLD, LYON, people(['anna', 'david'])),
    ];
    const refusal = await refusalOf(world.rosters.save(T, list, USER));
    expect(refusal).toMatchObject({
      code: 'team_member_elsewhere',
      params: { personName: 'david Test', teamName: 'Paris' },
    });
    expect(filtersFor(world.db.from, 'team_slots', 'not')).toEqual([
      ['team_id', 'in', `(${LYON})`],
    ]);
  });

  const refusing = (message: string, detail: Record<string, unknown>) => {
    const error = { code: '23514', message, details: JSON.stringify(detail) } as never;
    return setup({ ...WORLD, rpc: { save_teams: () => ({ data: null, error }) } });
  };

  it('a renamed team that changed at that moment is called by the name it has', async () => {
    const world = refusing('team_changed: other', { teamId: LYON });
    const list = [
      { teamId: PARIS, name: 'Lyon' },
      { teamId: LYON, name: 'Paris' },
    ];
    expect(await refusalOf(world.rosters.save(T, list, USER))).toMatchObject({
      code: 'team_changed',
      params: { team: 'Lyon' },
    });
  });
});
