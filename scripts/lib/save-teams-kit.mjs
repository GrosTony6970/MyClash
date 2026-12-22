/**
 * What the cases of `save_teams` (migration 0346) share: the rows, the rosters they start from, and the
 * call. For `save-teams-probe.mjs`, which runs the cases, and `save-teams-race.mjs`, the races.
 */
import { asService } from './armoury-calls-kit.mjs';
import { seat } from './team-roster-race.mjs';

// The 64xx range of the seed's ids: no other probe uses it.
const id = (n) => `ca5c0000-0000-4000-8000-0000000064${n}`;
export const TOURNAMENT = id('f1');
/** The Tournament of the races: its rows are changed for good. */
export const RACES = id('f2');
export const INDIVIDUAL = id('f3');
const OTHER = id('f4');
export const LYON = id('11');
export const PARIS = id('12');
export const NICE = id('13');
export const OSLO = id('14');
export const RED = id('15');
export const BLUE = id('16');
const PEOPLE = ['21', '22', '23', '24', '25', '26', '27', '28', '29', '2a'].map(id);
export const [ANNA, BEN, CLEO, DAN, EVE, FAY, GUS, HAL, JON, KIM] = PEOPLE;

export const reserve = (person) => seat(person, null);
/** Members as `rosterOf` reads them back: by Slot, the Reserves last. */
export const asRows = (members) => members.map((m) => [m.position, m.person_id, m.is_captain]);

/** Each team's roster as committed: what a caller reads. */
export const READ = {
  [LYON]: { size: 3, members: [seat(ANNA, 1, true), seat(BEN, 2), reserve(CLEO)] },
  [PARIS]: { size: 3, members: [seat(DAN, 1, true), seat(EVE, 2)] },
  [NICE]: { size: 3, members: [seat(FAY, 1), seat(GUS, 2)] },
  [OSLO]: { size: 3, members: [] },
  [RED]: { size: 3, members: [seat(JON, 1)] },
  [BLUE]: { size: 3, members: [seat(KIM, 1)] },
};

/** `save_teams` as the API calls it: one row per element, its id. */
export const saveTeams = (q, teams, tournament = TOURNAMENT) =>
  q`SELECT * FROM save_teams(${tournament}::uuid, ${q.json(teams)}) AS t(id)`;

export async function seedSaveTeams(watch, event) {
  for (const [tid, slug, kind] of [
    [TOURNAMENT, 'save-teams', 'team'],
    [RACES, 'save-races', 'team'],
    [INDIVIDUAL, 'save-individual', 'individual'],
    [OTHER, 'save-other', 'team'],
  ])
    await watch`INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind)
                VALUES (${tid}, ${event}, ${slug}, ${slug}, 'draft', ${kind})`;
  for (const [at, person] of PEOPLE.entries())
    await watch`INSERT INTO persons (id, event_id, given_name, family_name, email)
                VALUES (${person}, ${event}, ${`Save${at}`}, 'Probe', ${`save${at}@read.invalid`})`;
  for (const [team, tournament, name] of [
    [LYON, TOURNAMENT, 'Lyon'],
    [PARIS, TOURNAMENT, 'Paris'],
    [NICE, TOURNAMENT, 'Nice'],
    [OSLO, OTHER, 'Oslo'],
    [RED, RACES, 'Red'],
    [BLUE, RACES, 'Blue'],
  ]) {
    await watch`INSERT INTO teams (id, tournament_id, name, slug, size)
                VALUES (${team}, ${tournament}, ${name}, ${`save-${name.toLowerCase()}`}, 3)`;
    await watch.begin(async (tx) => {
      await asService(tx);
      await tx`SELECT replace_team_members(${team}::uuid, 3, ${tx.json(READ[team].members)})`;
    });
  }
}
