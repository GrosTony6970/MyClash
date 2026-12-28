// What somebody can have done at the "Open des Deux Rives" beside bouts of her own: a team, the crew, the Workshops.
// Each function adds one deed to the tables of `fighterTables`. It imports the other fixtures (vitest), so it is
// named in tsconfig.build.json's exclude list.
import type { SupabaseRow } from '../../common/testing/supabase-chain';
import { type fighterTables, fought, played } from './fighter.fixtures';
import type { HerBoutRow } from './fighter-reads';
import { dutyRow, eventRow, seat, session, teaches, tournament, workshop } from './recap.fixtures';

type Tables = ReturnType<typeof fighterTables>;

export const TEAM_OPEN = {
  ...tournament('t-teams', 'completed'),
  name: 'Team Open',
  weapon: 'Sabre',
};

type Seated = { position: number | null; name: [string, string] | null; left?: boolean };
const memberOf = ({ position, name, left = false }: Seated): SupabaseRow => ({
  id: `slot-${name?.[0] ?? position}`,
  position,
  person_id: name && `p-${name[0] === 'Léa' ? 'lea' : name[0]}`,
  is_captain: false,
  retired_at: left ? '2026-12-26T08:00:00Z' : null,
  persons: name && {
    given_name: name[0],
    family_name: name[1],
    global_person_id: null,
    hema_ratings_id: null,
    global_persons: null,
  },
});

/** As the roster read finds it, in no order: three hold a number, Slot 3 holds nobody, Iris is a Reserve. */
export const ROSTER = [
  memberOf({ position: null, name: ['Iris', 'Morel'] }),
  memberOf({ position: 4, name: ['Zoé', 'Lambert'] }),
  memberOf({ position: 3, name: null }),
  memberOf({ position: 3, name: ['Hugo', 'Blanc'], left: true }),
  memberOf({ position: 1, name: ['Léa', 'Fontaine'] }),
  memberOf({ position: 2, name: ['Tom', 'Mercier'] }),
];

export const teamRow = (over: SupabaseRow = {}): SupabaseRow => ({
  id: 'team-rives',
  tournament_id: TEAM_OPEN.id,
  name: 'Les Deux Rives',
  slug: 'les-deux-rives',
  size: 4,
  seed: null,
  color: null,
  logo_url: null,
  out_status: null,
  tournaments: TEAM_OPEN,
  team_slots: ROSTER,
  ...over,
});

/** A Pool bout of her team, in red, against a team that no answer may name; its score, hers first. */
export const foughtByTeam = (
  id: string,
  [hers, other]: [number, number],
  over: Partial<HerBoutRow> = {},
): HerBoutRow =>
  fought(id, [hers, other], {
    red_registration_id: null,
    blue_registration_id: null,
    winner_registration_id: null,
    red_team_id: 'team-rives',
    blue_team_id: '0pp0-team',
    winner_team_id: hers === other ? null : hers > other ? 'team-rives' : '0pp0-team',
    started_at: '2026-12-26T11:00:00Z',
    ...over,
  });

/** She sits in Slot 1 of the team, which fought these bouts. */
export function inATeam(
  tables: Tables,
  bouts: HerBoutRow[] = [foughtByTeam('m-team', [5, 0])],
  team: SupabaseRow = teamRow(),
): void {
  tables.team_slots.rows.push({
    id: `slot-lea-${String(team['id'])}`,
    person_id: 'p-lea',
    team_id: team['id'],
    tournament_id: team['tournament_id'],
    position: 1,
    created_at: '2026-12-01T10:00:00Z',
    retired_at: null,
    teams: { name: team['name'] },
  });
  tables.teams.rows.push(team, {
    ...teamRow({ id: '0pp0-team', name: 'Opponents of 0pp0' }),
    team_slots: [memberOf({ position: 1, name: ['Marc', 'Petit'] })],
  });
  // With the names of both sides, for a read that asks for them.
  const sides = { red_team: { name: 'Les Deux Rives' }, blue_team: { name: 'Opponents of 0pp0' } };
  const of = String(team['tournament_id']);
  tables.matches.rows.push(...bouts.map((bout) => ({ ...played(bout, of), ...sides })));
}

/** A bout she had a duty on, between two others: the Pool of the sabre, on piste 1, from 09:00 to 09:20. */
export const refereed = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
  ...played(
    fought(id, [5, 3], {
      red_registration_id: `0pp0-red-${id}`,
      blue_registration_id: `0pp0-blue-${id}`,
      winner_registration_id: `0pp0-red-${id}`,
    }),
  ),
  pool_id: 'pool-1',
  lice_id: 'l-1',
  back_in_play_at: null,
  phases: {
    type: 'pool',
    config_json: {},
    tournaments: { ...tournament('t-sabre', 'completed'), weapon: 'Sabre' },
  },
  ...over,
});

/** She refereed these bouts, one duty for each bout, in this role. */
export function onDuty(
  tables: Tables,
  bouts: SupabaseRow[] = [refereed('m-crew')],
  role: string | null = 'arbitre_declarant',
): void {
  tables.matches.rows.push(...bouts);
  for (const { id } of bouts) {
    const duty = dutyRow(`d-${String(id)}`, 'gp-lea', { match_id: id, role });
    tables.referee_assignments.rows.push(duty);
    for (const side of ['red', 'blue'])
      tables.registrations.rows.push({
        id: `0pp0-${side}-${String(id)}`,
        person_id: `0pp0-p-${side}-${String(id)}`,
      });
  }
}

/** The confirmed seat of somebody in a session. */
export const bookedBy = (personId: string, sessionId: string, over: SupabaseRow = {}) => ({
  ...seat(session(sessionId)),
  id: `seat-${personId}-${sessionId}`,
  user_id: personId,
  status: 'confirmed',
  ...over,
});

const instructor = (name: string, profileId: string | null = null) => ({
  id: `lead-${name}`,
  global_person_id: profileId,
  display_name: name,
});

/** She followed "Rapier basics" on 26 December from 14:00 to 16:00, with Paul Girard, and one other person did. */
export function followed(tables: Tables, over: SupabaseRow = {}): void {
  const by = workshop('w-rapier');
  tables.workshop_enrollments.rows.push(
    { ...seat(session('s-rapier'), { by }), status: 'confirmed', ...over },
    bookedBy('p-tom', 's-rapier'),
  );
  tables.workshops.rows.push({
    id: 'w-rapier',
    title: 'Rapier basics',
    workshop_instructors: [instructor('Paul Girard', 'gp-paul')],
  });
}

/** She taught "Sword and buckler" in one session, to two people. */
export function taught(tables: Tables, sessions = [session('s-buckler')]): void {
  tables.workshop_instructors.rows.push({
    ...teaches(sessions, workshop('w-buckler')),
  });
  tables.workshop_enrollments.rows.push(
    bookedBy('p-tom', 's-buckler'),
    bookedBy('p-zoe', 's-buckler'),
  );
  tables.workshops.rows.push({
    id: 'w-buckler',
    title: 'Sword and buckler',
    workshop_instructors: [instructor('Léa Fontaine', 'gp-lea')],
  });
}

/** An Event of the spring, for what must not count here. */
export const SPRING = eventRow({ id: 'e-spring', start_date: '2026-04-11' });
