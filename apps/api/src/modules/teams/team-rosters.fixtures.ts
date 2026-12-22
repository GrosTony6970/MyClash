import { HttpException } from '@nestjs/common';
import { storedReason } from '../../common/log-reason';
import type { NewTeamToSave, RosterToSave, StoredTeamToSave } from './team-rosters.types';
import {
  LYON,
  P,
  PARIS,
  rejectionOf,
  rosterRead,
  T,
  USER,
  setup,
  shown,
  type Name,
  type World,
} from './teams.members.composition.fixtures';

/**
 * Lists of teams for `TeamRostersService`, in the world of `teams.members.composition.fixtures.ts`: Lyon
 * holds Anna, Ben and Chloé, Paris holds Paul and Rose, teams of 3, and the Tournament has no Team rule.
 */
export const WORLD: World = {
  teams: [
    { id: LYON, size: 3, seats: ['anna', 'ben', 'chloe'] },
    { id: PARIS, size: 3, seats: ['paul', 'rose'] },
  ],
};

export const FROM_ONE_CLUB = { kind: 'club_same', min: 3 };
/** Lyon with Paul of another Club on a seat, though the Tournament wants three of one Club. */
export const BROKEN: World = {
  tournament: { team_rules: [FROM_ONE_CLUB] },
  teams: [
    { id: LYON, size: 3, seats: ['anna', 'ben', 'paul'] },
    { id: PARIS, size: 3, seats: ['rose'] },
  ],
};
/** What Lyon's row says of it. */
export const SHOWN = shown('club_same', { best: 2, min: 3 });

/** `seats[i]` on seat `i + 1`, then the Reserves. */
export const people = (seats: Name[], reserves: Name[] = [], captain?: Name): RosterToSave => ({
  seats: seats.map((name, at) => ({ position: at + 1, personId: P[name] })),
  reserves: reserves.map((name) => P[name]),
  captainPersonId: captain ? P[captain] : null,
});

/** A team that exists with a whole new roster, from the roster `world` seeds. */
export const changed = (
  world: World,
  teamId: string,
  roster: RosterToSave,
  over: Partial<StoredTeamToSave> & { size?: number } = {},
): StoredTeamToSave => {
  const { size = 3, ...rest } = over;
  return { teamId, roster: { ...roster, size }, expected: rosterRead(world, teamId), ...rest };
};

export const made = (name: string, over: Partial<NewTeamToSave> = {}): NewTeamToSave => ({
  teamId: null,
  name,
  size: 3,
  ...over,
});

/** The body of a refusal of ours; null when the call was taken. Any other error fails the test. */
export async function refusalOf(
  call: Promise<unknown>,
): Promise<({ kept: string; status: number } & Record<string, unknown>) | null> {
  const error = await rejectionOf(call);
  if (error === null) return null;
  if (!(error instanceof HttpException)) throw error;
  // What a draft would keep of it, in its row and in the audit log (ruling 1080.8).
  const kept = storedReason(error);
  const body = error.getResponse() as Record<string, unknown>;
  return { status: error.getStatus(), kept, ...body };
}

/** Checks `teams` in `world`: the refusal's body, or null. */
export const checking = (world: World, teams: Array<StoredTeamToSave | NewTeamToSave>) =>
  refusalOf(setup(world).rosters.check(T, teams, USER));
