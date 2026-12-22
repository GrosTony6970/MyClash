/**
 * teams-save-words.ts — why Claude's draft of teams cannot be made (slice S9, ruling 1080.5), in English,
 * by name. They are said before a draft is saved, never after a yes: what a refused Apply says names nobody
 * (ruling 1080.8, `teams-save-action.ts`). Each says what to send instead.
 */
import type { TeamOutStatus } from '@myclash/types/team-out';

/** The refusal of the teams of a Tournament that is over, by each tool and before Apply's claim. */
export const TEAMS_OVER = {
  code: 'teams_over',
  message: 'This Tournament has ended or been archived: its teams can no longer be changed.',
} as const;

/** What a team that may be out is called. */
export const teamCalled = (name: string, out: TeamOutStatus | null | undefined) =>
  out ? `${name} (${out}, and its people still count as on it)` : name;

export const TEAM_FAULTS = {
  nameHidden: () => 'A name of a team cannot hold an email address or an id: ask for another name.',
  peopleForNew: (team: string) =>
    `\`people\` is for a new team: say who takes which seat of ${team} with \`seats\`.`,
  onlyStored: (team: string) =>
    `${team} is a new team, so nobody leaves it and it has no other name yet: leave out \`remove\`, ` +
    '`reserves.remove` and `newName`.',
  peopleOrSeats: (team: string) => `For ${team}, give \`people\` or \`seats\`, not both.`,
  noSize: (team: string) =>
    `This Tournament has no team size: ask how many seats ${team} has, and give \`size\`.`,
  tooManyPeople: (team: string, people: number, size: number) =>
    `${people} people for the ${size} ${size === 1 ? 'seat' : 'seats'} of ${team}: ask who is a ` +
    'Reserve (`reserves.add`), or give another `size`.',
  tooManyMembers: (team: string, size: number, reserves: number) =>
    `${team} would have ${size} seats and ${reserves} in reserve: a team has at most 10 of both together.`,
  seatTwice: (team: string, seat: number) => `Seat ${seat} of ${team} is given to two people.`,
  seatAboveSize: (team: string, seat: number, size: number) =>
    `${team} has ${size} ${size === 1 ? 'seat' : 'seats'}, so it has no seat ${seat}. Another \`size\` ` +
    'changes that.',
  twoPlaces: (team: string, who: string) =>
    `${who} is given two places in ${team}: give each person one.`,
  twoTeams: (who: string, teams: string) => `${who} is given a place in two teams (${teams}).`,
  notOnTeam: (team: string, who: string) => `${who} is not on ${team}, so they cannot leave it.`,
  noReserve: (team: string, who: string) => `${who} is not a Reserve of ${team}.`,
  /** Ruling 1080.5: the tool never decides where somebody goes. */
  displaced: (team: string, who: string, seat: number) =>
    `${who} has seat ${seat} of ${team}, which this takes: does ${who} leave the team, or become a ` +
    'Reserve? Ask, then name them in `remove` or in `reserves.add`.',
  elsewhere: (who: string, team: string) =>
    `${who} is on ${team}: take them off it in the same draft, with \`remove\` on that team.`,
  captainNotOn: (team: string, who: string) =>
    `${who} is not on ${team} after this change, so they cannot be its Captain.`,
  nameTaken: (team: string, name: string) =>
    `Another team has the name ${name} already, so ${team} cannot take it.`,
  newNameTaken: (name: string) =>
    `There is a team ${name} already: leave out \`create\` to change it, or ask for another name.`,
  overCap: (inCount: number, added: number, cap: number) =>
    `This Tournament takes at most ${cap} teams and has ${inCount}: ${added} more do not fit. Raise its ` +
    'maximum with draft_tournament_settings, or make fewer.',
  running: (team: string) =>
    `A Match of ${team} is running, so its people and its size cannot change now.`,
  sizeLocked: (team: string) => `${team} has fought a Match, so its size cannot change any more.`,
  nothing: (team: string) => `Nothing changes for ${team}: leave it out.`,
  acceptNobody: (team: string) =>
    `${team} has nobody on it yet, so it breaks no rule to accept: leave out \`accept\`.`,
  acceptUnreadable: () =>
    'MyClash cannot read the team rules of this Tournament, so there is nothing to accept: look at its ' +
    'settings in MyClash.',
  acceptNothing: (team: string, kinds: string) =>
    `Nothing to accept on ${team} for ${kinds}: it meets that rule, it was accepted already, or the ` +
    'Tournament has no such rule.',
} as const;

/** The owner's refusals that a race alone can bring: each reads well when a name is missing. */
export function ownerWords(code: string, params: Record<string, unknown>): string {
  const said = (key: string) => (typeof params[key] === 'string' ? params[key] : null);
  switch (code) {
    case 'team_name_taken':
      return said('name')
        ? `Another team took the name ${said('name')} just now.`
        : 'Another team took one of these names just now.';
    case 'team_member_elsewhere':
      return said('personName') && said('teamName')
        ? `${said('personName')} came onto ${said('teamName')} just now.`
        : 'Somebody of this list came onto another team just now.';
    case 'team_accept_nobody':
      return TEAM_FAULTS.acceptNobody(said('team') ?? 'A new team');
    default:
      return 'The teams of this Tournament changed just now.';
  }
}
