/**
 * teams-draft.ts — `draft_teams`, Claude's draft of teams made or changed (slice S9; rulings 1076, 1077,
 * 1080). Marie says "Lyon A is Marc, Paul and Hugo, Anna in reserve, Marc is captain". The tool saves ONE
 * draft and answers it in words with a confirmation (`saveDraft`); her "yes" is `apply_draft`.
 *
 * The order: the draft gate; the Tournament, one of teams and not over; the teams and the people by name;
 * then the builder of the draft (`teams-save-action.ts`), which plans each team and asks its owner. What is
 * wrong with the names is said with everything else, in one refusal.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TEAM_RULE_KINDS, type TeamRuleKind } from '@myclash/types/team-rules';
import { TOURNAMENT_COLORS } from '@myclash/types/word-keys';
import { z } from 'zod';
import { fold } from '../../../common/fold';
import { isOver } from '../../../common/live-status';
import { readTournamentToEnter } from '../../organizer-ai-assistant/registrations-add-action';
import { teamsAction } from '../../organizer-ai-assistant/teams-save-action';
import {
  MAX_PEOPLE_PER_DRAFT,
  MAX_TEAMS_PER_DRAFT,
  type TeamAsk,
} from '../../organizer-ai-assistant/teams-save-draft';
import { readTeamsGround, type TeamsGround } from '../../organizer-ai-assistant/teams-save-ground';
import { TEAMS_OVER } from '../../organizer-ai-assistant/teams-save-words';
import {
  peopleByName,
  shownName,
  type AskedPerson,
  type PeopleProblemKind,
} from '../../persons/person-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_END,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn, type McpEvent } from './readable-event';

export interface AskedTeam {
  name: string;
  create?: boolean;
  people?: AskedPerson[];
  newName?: string;
  size?: number;
  color?: string | null;
  seed?: number | null;
  seats?: { seat: number; person: AskedPerson }[];
  reserves?: { add?: AskedPerson[]; remove?: AskedPerson[] };
  remove?: AskedPerson[];
  captain?: AskedPerson | null;
  accept?: TeamRuleKind[];
}

export interface DraftTeamsArgs {
  event: string;
  tournament: string;
  teams: AskedTeam[];
}

/** The team Tournament the teams are of, or why they are not changed from here. */
export async function teamTournament(
  event: McpEvent,
  tournamentSlug: string,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<TeamsGround | McpRefusal> {
  const found = await readableTournamentIn(event, tournamentSlug, caller, deps);
  if (isRefusal(found)) return found;
  const db = deps.supabase.service;
  const now = await readTournamentToEnter(db, event.id, found.tournamentId);
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!now) return noTournamentRefusal(tournamentSlug, event);
  if (now.entrantKind !== 'team') {
    return {
      refusal:
        `${shownName(now.name) ?? 'This Tournament'} takes Fighters one by one, so it has no teams: ` +
        'draft_registrations registers people in it.',
    };
  }
  if (isOver(now.status)) return { refusal: TEAMS_OVER.message };
  const ground = await readTeamsGround(db, deps, event.id, now.id);
  return ground ?? noTournamentRefusal(tournamentSlug, event);
}

/** Every person an asked team names, in one fixed order: `personOf` takes them back in it. */
const personsOf = ({ people, seats, reserves, remove, captain }: AskedTeam): AskedPerson[] => [
  ...(people ?? []),
  ...(seats ?? []).map(({ person }) => person),
  ...(reserves?.add ?? []),
  ...(reserves?.remove ?? []),
  ...(remove ?? []),
  ...(captain ? [captain] : []),
];

/** What to do about each problem of a name: somebody on a team is on the Event. */
const ADVICE: Readonly<Record<PeopleProblemKind, string>> = {
  missing: 'Add them first with draft_people, or correct the name.',
  otherClub: 'Ask again with that club, or give no club.',
  several: 'Say which one with `club`.',
  twins: 'Put them on their team in MyClash.',
  hidden: 'Put them on their team in MyClash.',
};

/** The ids of the teams the list names (null: to make; undefined: found by nobody), and what is wrong. */
function teamsNamed({ teams, tournament }: TeamsGround, asked: readonly AskedTeam[]) {
  const names = teams.map(({ name }) => shownName(name)).filter((name) => name !== null);
  const there =
    names.length === 0
      ? `${shownName(tournament.name) ?? 'This Tournament'} has no team yet.`
      : `Its teams: ${names.join(', ')}.`;
  const problems: string[] = [];
  const seen = new Set<string>();
  const ids = asked.map(({ name, create }) => {
    const shown = shownName(name.trim()) ?? 'the name you gave';
    if (seen.has(fold(name.trim()))) {
      problems.push(`${shown} is in the list twice: say everything about a team once.`);
    }
    seen.add(fold(name.trim()));
    if (create) return null;
    const own = teams.filter((team) => fold(team.name.trim()) === fold(name.trim()));
    if (own.length === 1) return own[0]!.id;
    problems.push(
      own.length > 1
        ? `Several teams have the name ${shown}: change them on the Teams page of MyClash.`
        : `No team ${shown} here. ${there} For a new team, give \`create\`: true.`,
    );
    return undefined;
  });
  return { ids, problems };
}

/** The list as the builder takes it, by ids, with every problem of a name. */
function asksOf(ground: TeamsGround, asked: readonly AskedTeam[], eventName: string) {
  const { ids, problems } = teamsNamed(ground, asked);
  const found = peopleByName(ground.roster, asked.flatMap(personsOf), `on ${eventName}`);
  let next = 0;
  // Somebody who was not found is left out: the refusal says it, and nothing is planned around them.
  const take = (count: number) =>
    found.people.slice(next, (next += count)).map((person) => person?.id ?? null);
  const known = (count: number) => take(count).filter((id) => id !== null);
  const asks = asked.flatMap((team, at): TeamAsk[] => {
    const { newName, size, color, seed, captain, accept } = team;
    const people = known(team.people?.length ?? 0);
    const seated = take(team.seats?.length ?? 0);
    const reservesAdd = known(team.reserves?.add?.length ?? 0);
    const reservesRemove = known(team.reserves?.remove?.length ?? 0);
    const remove = known(team.remove?.length ?? 0);
    const [captainId] = captain ? take(1) : [];
    const teamId = ids[at];
    // Its people were taken from the list all the same: the next team's come after them.
    if (teamId === undefined) return [];
    const ask: TeamAsk = {
      teamId,
      name: team.name.trim(),
      ...(newName !== undefined && { newName: newName.trim() }),
      ...(size !== undefined && { size }),
      ...(color !== undefined && { color }),
      ...(seed !== undefined && { seed }),
      people,
      seats: seated.flatMap((personId, index) =>
        personId === null ? [] : [{ seat: team.seats![index]!.seat, personId }],
      ),
      reservesAdd,
      reservesRemove,
      remove,
      ...(captain === null && { captain }),
      ...(captainId && { captain: captainId }),
      accept: [...new Set(accept)],
    };
    return [ask];
  });
  return {
    asks,
    problems: [...problems, ...found.problems.map(({ kind, words }) => `${words} ${ADVICE[kind]}`)],
  };
}

/** `draft_teams`: teams of one Tournament, new and existing, as one draft. */
export async function draftTeams(
  args: DraftTeamsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const ground = await teamTournament(gate.event, args.tournament, caller, deps);
  if (isRefusal(ground)) return ground;
  const { asks, problems } = asksOf(ground, args.teams, gate.event.name);
  const ask = { db: deps.supabase.service, owners: deps, actorUserId: caller.userId };
  const built = await teamsAction(ask, ground, asks, problems);
  if ('gone' in built) return { refusal: 'The teams changed just now. Ask again.' };
  if ('refusals' in built) return { refusal: built.refusals.join(' ') };
  return saveDraft(gate, [built.action], caller, deps);
}

/** Plain capped strings: our own checks word what is wrong with a name, and quote no address. */
const person = z.strictObject({
  name: z.string().min(1).max(200),
  club: z.string().max(300).optional(),
});
/** A team has at most 10 seats and Reserves: no list of people of one team is longer. */
const people = z.array(person).max(10);
const size = z.number().int().min(1).max(10);
const teamName = z.string().trim().min(1).max(120);

const team = z.strictObject({
  name: teamName,
  create: z.boolean().optional(),
  people: people.optional(),
  newName: teamName.optional(),
  size: size.optional(),
  color: z.enum(TOURNAMENT_COLORS).nullable().optional(),
  seed: z.number().int().min(1).nullable().optional(),
  seats: z
    .array(z.strictObject({ seat: size, person }))
    .max(10)
    .optional(),
  reserves: z.strictObject({ add: people.optional(), remove: people.optional() }).optional(),
  remove: people.optional(),
  captain: person.nullable().optional(),
  accept: z.array(z.enum(TEAM_RULE_KINDS)).max(TEAM_RULE_KINDS.length).optional(),
});

const teams = z
  .array(team)
  .min(1)
  .max(MAX_TEAMS_PER_DRAFT, `At most ${MAX_TEAMS_PER_DRAFT} teams in one draft.`)
  .refine(
    (list) => list.flatMap(personsOf).length <= MAX_PEOPLE_PER_DRAFT,
    `At most ${MAX_PEOPLE_PER_DRAFT} people in one draft of teams.`,
  );

const DESCRIPTION =
  'Draft teams of a team Tournament, made or changed: nothing is saved before the person says yes. Read ' +
  'them each change AND the whole team after it (`after`: every seat, the empty ones too, the Reserves, ' +
  'the Captain), then ask: on yes call apply_draft with the `confirmation`, on no reject_draft, never ' +
  'without their answer. A team that breaks a team rule is refused first: name the rule and ask whether ' +
  'they accept the team as it is; only after a clear yes, call again with that rule in `accept`. ' +
  '`event` and `tournament` are web addresses (event_info); tournament_teams gives the teams. `teams` ' +
  'is 1 to 32, saved all or none, so a swap between two teams is one draft. A new team: `name`, ' +
  "`create` true, `people` (on the seats from 1), `size` when it is not the Tournament's. For a team " +
  'there is, give the changes only, as whoever you do not name stays: `seats` `{ seat, person }`, ' +
  '`reserves` `{ add, remove }`, `remove` (off the team), `captain` (null: nobody), `newName`, `size`, ' +
  '`color`, `seed` (null: none). A person is `{ name, club? }`, `club` only when two share a name: then ' +
  'say it. Never guess where somebody goes: when a seat holder is displaced, it asks; ask the person. ' +
  'Somebody on another team is taken off it in the same draft. Say of each team its `rules` in their ' +
  '`words` ("accepted although" is what the yes accepts), and, when so: `out`; `inNoPool`: the Pools or ' +
  'the bracket are drawn, and this new team is in none; `mayMoveReferees`: whoever comes and referees at ' +
  'the time of a Match of the team loses that duty; `ratingsNotRead`; `notFullyChecked`: MyClash cannot ' +
  'check the whole team against the referees; `rulesUnreadable`: no team was judged.';

export function registerTeamsDraft(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_teams',
    {
      description: DESCRIPTION + TOURNAMENT_DRAFT_END,
      inputSchema: { event: slug, tournament: slug, teams },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_teams', () => draftTeams(input as DraftTeamsArgs, caller, deps)),
  );
}
