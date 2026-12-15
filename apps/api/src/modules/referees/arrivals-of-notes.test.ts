import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { arrivalsOfNotes, type NameNote } from './arrivals-of-notes';

/**
 * Paul won his quarter-final and entered semi-final 1. Anna and Ben are Lyon's members; Lyon fights
 * team bouts tb-1 and tb-2. A note is checked against the bout and the team as they are now.
 */

const bout = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  status: 'scheduled',
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  ...over,
});
const seat = (id: string, person_id: string | null, global: string | null, retired_at = null) => ({
  id,
  position: 1,
  person_id,
  is_captain: false,
  retired_at,
  persons: { given_name: id, family_name: '', global_person_id: global },
});

const world = (over: { matches?: unknown[]; seats?: unknown[] } = {}) =>
  mockSupabase({
    matches: {
      rows: (over.matches ?? [
        bout('semi-1', { red_registration_id: 'reg-paul' }),
        bout('tb-1', { red_team_id: 'lyon', blue_team_id: 'paris' }),
        bout('tb-2', { red_team_id: 'nantes', blue_team_id: 'lyon' }),
        bout('tb-old', { red_team_id: 'lyon', status: 'completed' }),
      ]) as never,
    },
    registrations: {
      rows: [
        { id: 'reg-paul', persons: { global_person_id: 'gp-paul' } },
        { id: 'reg-guest', persons: { global_person_id: null } },
      ],
    },
    teams: {
      rows: [
        {
          id: 'lyon',
          tournament_id: 't-1',
          name: 'Lyon',
          slug: 'lyon',
          size: 3,
          team_slots: over.seats ?? [
            seat('s1', 'p-anna', 'gp-anna'),
            seat('s2', 'p-ben', 'gp-ben'),
          ],
        },
      ],
    },
  });

const note = (over: Partial<NameNote>): NameNote => ({
  id: 'n1',
  event_id: 'e1',
  match_id: null,
  registration_id: null,
  team_id: null,
  person_id: null,
  attempts: 0,
  already_in_pool: false,
  ...over,
});

const entered = async (db: ReturnType<typeof world>, ...notes: NameNote[]) =>
  (await arrivalsOfNotes(db.service as never, notes)).map((a) => [a.personId, [...a.matchIds]]);

const paulInSemi = note({ match_id: 'semi-1', registration_id: 'reg-paul' });

describe('arrivalsOfNotes', () => {
  it("reads a Fighter's name in a bout as her Global Person", async () => {
    const db = world();
    expect(await entered(db, paulInSemi)).toEqual([['gp-paul', ['semi-1']]]);
    expect(selectsFor(db.from, 'matches')).toContain(
      'id, red_registration_id, blue_registration_id, red_team_id, blue_team_id',
    );
    expect(selectsFor(db.from, 'registrations')).toContain('id, persons(global_person_id)');
    expect(filtersFor(db.from, 'matches', 'eq')).toContainEqual(['status', 'scheduled']);
  });

  it('drops a name that left the bout again: the result was corrected', async () => {
    const db = world({ matches: [bout('semi-1', { red_registration_id: 'reg-marc' })] });
    expect(await entered(db, paulInSemi)).toEqual([]);
  });

  it('drops a bout that does not wait any more', async () => {
    const started = bout('semi-1', { red_registration_id: 'reg-paul', status: 'running' });
    expect(await entered(world({ matches: [started] }), paulInSemi)).toEqual([]);
  });

  it("reads a team's name in a bout as each of its members", async () => {
    expect(await entered(world(), note({ match_id: 'tb-1', team_id: 'lyon' }))).toEqual([
      ['gp-anna', ['tb-1']],
      ['gp-ben', ['tb-1']],
    ]);
  });

  it('reads a member who joined as entering every waiting bout of the team', async () => {
    expect(await entered(world(), note({ team_id: 'lyon', person_id: 'p-anna' }))).toEqual([
      ['gp-anna', ['tb-1', 'tb-2']],
    ]);
  });

  it('drops a member who left the team again', async () => {
    const db = world({ seats: [seat('s2', 'p-ben', 'gp-ben')] });
    expect(await entered(db, note({ team_id: 'lyon', person_id: 'p-anna' }))).toEqual([]);
  });

  it('drops a Person with no Global Person: rule 8 cannot see her', async () => {
    const db = world({ matches: [bout('semi-1', { blue_registration_id: 'reg-guest' })] });
    expect(await entered(db, note({ match_id: 'semi-1', registration_id: 'reg-guest' }))).toEqual(
      [],
    );
  });

  it('keeps the bouts of a Pool she was already in apart, unless a note says she is new to one', async () => {
    const db = world({
      matches: [
        bout('semi-1', { red_registration_id: 'reg-paul' }),
        bout('bronze', { blue_registration_id: 'reg-paul' }),
      ],
    });
    const known = { registration_id: 'reg-paul', already_in_pool: true };
    const arrivals = await arrivalsOfNotes(db.service as never, [
      note({ id: 'n1', match_id: 'semi-1', ...known }),
      note({ id: 'n2', match_id: 'bronze', ...known }),
      note({ id: 'n3', match_id: 'bronze', registration_id: 'reg-paul' }),
    ]);
    expect(arrivals.map((a) => [[...a.matchIds], [...a.knownIn]])).toEqual([
      [['semi-1', 'bronze'], ['semi-1']],
    ]);
  });

  it('joins the notes of one person', async () => {
    const twice = bout('bronze', { blue_registration_id: 'reg-paul' });
    const db = world({ matches: [bout('semi-1', { red_registration_id: 'reg-paul' }), twice] });
    const second = note({ id: 'n2', match_id: 'bronze', registration_id: 'reg-paul' });
    expect(await entered(db, paulInSemi, second)).toEqual([['gp-paul', ['semi-1', 'bronze']]]);
  });
});
