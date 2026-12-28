/**
 * The cards of the crew (rulings 1901, 1923, 1926), the piste and the table alike: how many bouts, how long, which
 * finals, and the Fighters of those bouts. Who refereed what is `refereesOfBouts`'s, through `readCrewBouts`.
 */
import type { PhaseType } from '@myclash/rules';
import { medalBoutOf } from '@myclash/types/presentation';
import type { RecapCard } from '@myclash/types/recap';
import type { SupabaseClient } from '@supabase/supabase-js';
import { isPublicTournamentEmbed } from '../../common/auth/competition-visibility';
import { readEveryRowOfListOrFault } from '../../common/read-every-row-in-chunks';
import { endedByForfeitRecord } from '../matches/forfeit-end-reason';
import type { RefereeRole } from '../referees/qualifications.service';
import { teamRostersOf } from '../teams/team-roster-read';
import { orLeftOut } from './left-out';
import type { RecapCards } from './pick-cards';
import { type CrewBoutRow, type RecapPerson, type TournamentRow, wasRefereed } from './recap-parts';
import { idsOf, readCrewBouts } from './recap-reads';

export type HerCrewBoutRow = CrewBoutRow & {
  scheduled_at: string | null;
  ended_at: string | null;
  back_in_play_at: string | null;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
  phases: {
    type: PhaseType;
    config_json: Record<string, unknown> | null;
    tournaments: (TournamentRow & { weapon: string | null }) | null;
  } | null;
  bracket_slots: { round: number; position: number } | null;
};

export const HER_CREW_BOUT_SELECT =
  'id, pool_id, lice_id, status, started_at, scheduled_at, ended_at, back_in_play_at, end_reason, ' +
  'red_registration_id, blue_registration_id, red_team_id, blue_team_id, ' +
  'phases(type, config_json, tournaments(id, weapon, status, events(id, status, event_kind))), ' +
  'bracket_slots(round, position)';

/** One role she had on one bout. */
interface HerDuty {
  bout: HerCrewBoutRow;
  role: string | null;
}

export interface CrewPart {
  bouts: number;
  cards: RecapCards;
}

export async function readCrewPart(db: SupabaseClient, person: RecapPerson): Promise<CrewPart> {
  const crew = await orLeftOut('the bouts of the crew of a recap', () =>
    readCrewBouts<HerCrewBoutRow>(db, [person], HER_CREW_BOUT_SELECT),
  );
  const duties = (crew ?? []).filter(
    ({ bout, personId }) =>
      personId === person.globalPersonId &&
      isPublicTournamentEmbed(bout.phases?.tournaments) &&
      wasRefereed(bout),
  );
  const bouts = boutsOf(duties);
  const fighters = await orLeftOut('the Fighters of a recap', () => countFighters(db, bouts));
  return {
    bouts: bouts.length,
    cards: {
      crew: crewCardOf(duties),
      timeAtPiste: timeAtPisteOf(bouts),
      medalBouts: medalBoutsOf(bouts),
      thankYou: fighters ? { kind: 'thankYou', fighters } : undefined,
    },
  };
}

/** Each bout once: she can have two roles on one. */
const boutsOf = (duties: readonly HerDuty[]): HerCrewBoutRow[] => [
  ...new Map(duties.map(({ bout }) => [bout.id, bout])).values(),
];

const TABLE_ROLE: RefereeRole = 'arbitre_table';

/** The table has its own count. Every other role, one the organiser made and a duty with none, is the piste's. */
export function crewCardOf(
  duties: readonly HerDuty[],
): Extract<RecapCard, { kind: 'crew' }> | undefined {
  const bouts = boutsOf(duties);
  if (bouts.length === 0) return undefined;
  const isTable = ({ role }: HerDuty) => role === TABLE_ROLE;
  return {
    kind: 'crew',
    piste: boutsOf(duties.filter((duty) => !isTable(duty))).length,
    table: boutsOf(duties.filter(isTable)).length,
    bouts: bouts.length,
    pistes: idsOf(bouts.map(({ lice_id }) => lice_id)).length,
  };
}

const ONE_MINUTE = 60_000;
/** A longer bout was left open: it says nothing of the time somebody spent there. */
const LONGEST_BOUT_MS = 120 * ONE_MINUTE;
const LEAST_TO_SAY_MS = 30 * ONE_MINUTE;

/**
 * Its end is the end of the fight. A forfeit record (a result put by hand is one) and a Reopen write the end
 * again, maybe an hour later: that bout adds no time, for a time too short is better than one too long.
 */
const endStands = (bout: HerCrewBoutRow): boolean =>
  bout.back_in_play_at === null && !endedByForfeitRecord(bout);

/** From the start to the end of each bout, the overlaps counted once (ruling 1923). */
export function timeAtPisteOf(
  bouts: readonly HerCrewBoutRow[],
): Extract<RecapCard, { kind: 'timeAtPiste' }> | undefined {
  const spans = bouts
    .filter(endStands)
    .map(({ started_at, ended_at }) => ({
      start: Date.parse(started_at ?? ''),
      end: Date.parse(ended_at ?? ''),
    }))
    // A bout with no start or no end has no length here: NaN is not at most two hours.
    .filter(({ start, end }) => end - start <= LONGEST_BOUT_MS)
    .sort((one, other) => one.start - other.start);
  let [ms, counted] = [0, -Infinity];
  for (const { start, end } of spans) {
    ms += Math.max(0, end - Math.max(start, counted));
    counted = Math.max(counted, end);
  }
  return ms >= LEAST_TO_SAY_MS ? { kind: 'timeAtPiste', ms } : undefined;
}

const instantOf = (at: string | null) => (at === null ? 0 : Date.parse(at));

/** The finals and the bouts for third place among them, by the clock. */
export function medalBoutsOf(
  bouts: readonly HerCrewBoutRow[],
): Extract<RecapCard, { kind: 'medalBouts' }> | undefined {
  const medals = bouts
    .flatMap(({ phases, bracket_slots: slot, started_at, scheduled_at }) => {
      const medal = medalBoutOf({
        phaseType: phases?.type ?? null,
        round: slot?.round ?? null,
        position: slot?.position ?? null,
        config: phases?.config_json ?? null,
      });
      const weapon = phases?.tournaments?.weapon ?? null;
      return medal ? [{ medal, weapon, at: started_at ?? scheduled_at }] : [];
    })
    .sort((one, other) => instantOf(one.at) - instantOf(other.at));
  return medals.length > 0 ? { kind: 'medalBouts', bouts: medals } : undefined;
}

/** The people of both sides, each once: the Person of an entry, or those who hold a number in a team now. */
async function countFighters(
  db: SupabaseClient,
  bouts: readonly HerCrewBoutRow[],
): Promise<number> {
  const entryIds = bouts.flatMap((bout) => [bout.red_registration_id, bout.blue_registration_id]);
  const teamIds = bouts.flatMap((bout) => [bout.red_team_id, bout.blue_team_id]);
  const [entries, rosters] = await Promise.all([
    readEveryRowOfListOrFault<{ id: string; person_id: string }>(
      'the read of registrations',
      idsOf(entryIds),
      (piece) => db.from('registrations').select('id, person_id').in('id', piece),
    ),
    teamRostersOf(db, { teamIds: idsOf(teamIds) }),
  ]);
  const holders = rosters.flatMap(({ members }) =>
    members.filter(({ position }) => position !== null),
  );
  return idsOf([
    ...entries.map(({ person_id }) => person_id),
    ...holders.map(({ personId }) => personId),
  ]).length;
}
