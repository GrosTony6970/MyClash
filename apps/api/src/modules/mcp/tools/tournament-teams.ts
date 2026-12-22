/**
 * tournament-teams.ts — `tournament_teams`: the teams of a team Tournament as its Teams tab shows them
 * (slice S9, ruling 1080.13). Marie asks "who is on Lyon A, and which teams are not complete?" before she
 * has a team changed, and Claude reads here what a draft of teams did when its answer was lost.
 *
 * The bar is the Teams list's: a member of the Event's club. A finding on the women rule reaches only a
 * reader who may read contact fields (`listForReader`), and names nobody here (ruling 1080.7). It writes
 * nothing, so it answers in maintenance and for an Event that is over. Never a person's rating, a HEMA
 * Ratings id or an id.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createTranslator, messages } from '@myclash/i18n';
import type { TeamOutStatus } from '@myclash/types/team-out';
import { teamRuleFindingText } from '@myclash/types/team-rule-text';
import {
  shownFindingOf,
  type TeamComposition,
  type TeamRuleFinding,
} from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';
import { ForbiddenException } from '@nestjs/common';
import { z } from 'zod';
import { mayReadContactFields } from '../../../common/auth/contact-fields';
import { assertTournamentMember } from '../../../common/auth/event-authz';
import { readTournamentToEnter } from '../../organizer-ai-assistant/registrations-add-action';
import {
  personWords,
  readEventPeople,
  shownName,
  shownOf,
  type EventPerson,
} from '../../persons/person-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentId } from './readable-event';

/** How many teams a call answers when the model names no `limit`. The bounds live in the schema. */
const DEFAULT_LIMIT = 50;

const english = createTranslator(messages.en);

export interface TournamentTeamsArgs {
  event: string;
  tournament: string;
  limit?: number;
  offset?: number;
}

interface TeamAnswer {
  name: string | null;
  /** The number of seats. */
  size: number;
  seed: number | null;
  color: string | null;
  /** Only when the team is out of the Tournament. */
  status?: TeamOutStatus;
  /** `seat` null: a Reserve. `club` only when another person of the Event has that name (null: none). */
  members: { name: string | null; club?: string | null; seat: number | null; captain?: true }[];
  emptySeats: number[];
  /** The team rules it does not meet; absent when the Tournament has none. */
  rules?: { status: TeamRuleFinding['status']; accepted: boolean; words: string }[];
  /** A rule that only the organisers may read needs attention. */
  anotherRule?: true;
  /** MyClash cannot check every Fighter of it against the referees. */
  notFullyChecked?: true;
}

export interface TournamentTeamsAnswer {
  event: string;
  tournament: string | null;
  /** How many teams there are, before `limit` and `offset`. */
  total: number;
  /** The stored team rules cannot be read: no team was judged. */
  rulesUnreadable?: true;
  teams: TeamAnswer[];
}

/** The rules a team does not meet, each in the words of the Teams tab. */
function rulesOf(composition: TeamComposition, roster: readonly EventPerson[]) {
  const namesOf = (found: TeamRuleFinding) =>
    shownFindingOf(found)
      .personIds.map((id) => shownOf(roster, id))
      .map((person) => (person ? personWords(person) : 'somebody MyClash cannot name here'))
      .join(', ');
  return composition.findings
    .filter(({ status }) => status !== 'meets')
    .map((found) => ({
      status: found.status,
      accepted: found.accepted,
      words: teamRuleFindingText(english, found, namesOf(found)),
    }));
}

function teamAnswer(team: TeamWire, roster: readonly EventPerson[]): TeamAnswer {
  const { composition } = team;
  const taken = new Set(team.members.map(({ position }) => position));
  return {
    name: shownName(team.name),
    size: team.size,
    seed: team.seed,
    color: shownName(team.color),
    ...(team.outStatus && { status: team.outStatus }),
    members: team.members.map(({ personId, position, captain }) => ({
      ...(shownOf(roster, personId) ?? { name: null }),
      seat: position,
      ...(captain && { captain }),
    })),
    emptySeats: Array.from({ length: team.size }, (_, at) => at + 1).filter((n) => !taken.has(n)),
    ...(composition && !composition.rulesUnreadable && { rules: rulesOf(composition, roster) }),
    ...(composition?.withheld && { anotherRule: true as const }),
    ...(team.unchecked && { notFullyChecked: true as const }),
  };
}

export async function tournamentTeams(
  args: TournamentTeamsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<TournamentTeamsAnswer | McpRefusal> {
  const found = await readableTournamentId(args.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  const { event, tournamentId } = found;
  const tournament = await readTournamentToEnter(deps.supabase.service, event.id, tournamentId);
  if (!tournament) return noTournamentRefusal(args.tournament, event);
  const name = shownName(tournament.name);
  let role: Awaited<ReturnType<typeof assertTournamentMember>>;
  try {
    role = await assertTournamentMember(deps, tournamentId, caller.userId);
  } catch (refused) {
    if (!(refused instanceof ForbiddenException)) throw refused;
    return {
      refusal: `Only the organisation's members can see the teams of ${name ?? 'this Tournament'} here.`,
    };
  }
  if (tournament.entrantKind !== 'team') {
    return {
      refusal: `${name ?? 'This Tournament'} has no teams: Fighters enter it one by one. event_people says who is in it.`,
    };
  }
  const [roster, teams] = await Promise.all([
    readEventPeople(deps.supabase.service, event.id),
    deps.teams.list(tournamentId, () => mayReadContactFields(deps.supabase, role, caller.userId)),
  ]);
  const from = args.offset ?? 0;
  return {
    event: event.name,
    tournament: name,
    total: teams.length,
    ...(teams.some(({ composition }) => composition?.rulesUnreadable) && {
      rulesUnreadable: true as const,
    }),
    teams: teams
      .slice(from, from + (args.limit ?? DEFAULT_LIMIT))
      .map((team) => teamAnswer(team, roster)),
  };
}

export function registerTournamentTeams(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'tournament_teams',
    {
      description:
        'The teams of a team Tournament with who is on each, as its Teams tab shows them: by seed, ' +
        'then by name. `event` and `tournament` are their web addresses (event_info). Each team has ' +
        'its `size` (how many seats), `seed`, `color`, a `status` only when it is out (withdrawn or ' +
        'disqualified), its `members` (`seat`: its number, or null for a Reserve; `captain`; a `club` ' +
        'only when another person of the Event has that name, null for none: then say it) and its ' +
        '`emptySeats`. `rules` are the team rules it does not meet, in `words`: `status` breaks, ' +
        'missing (data MyClash does not have) or incomplete (an empty seat can still meet it); ' +
        '`accepted` true: the organiser accepted the team as it is. No `rules`: the Tournament has ' +
        'none. `anotherRule`: a rule that only the organisers may read needs attention. ' +
        '`rulesUnreadable`: MyClash could not read the rules, so no team was judged; say so, never ' +
        'that they are met. `notFullyChecked`: MyClash cannot check the whole team against the ' +
        'referees, for an empty seat or a member with no MyClash profile. `total` counts the teams; ' +
        '`limit` is 1 to 100 (default 50) and `offset` skips the ones already read: when `total` is ' +
        'more than you read, say so or read on. It never says a rating of a person. Read it before ' +
        'you change a team (draft_teams), draw teams (draft_team_draw), take one out or bring it back ' +
        '(draft_team_out, draft_team_back) or delete one (draft_team_delete), and after a yes whose ' +
        'answer was lost. A `name` MyClash cannot show is ' +
        "null. For the organisation's members.",
      inputSchema: {
        event: slug,
        tournament: slug,
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) => answer('tournament_teams', () => tournamentTeams(input, caller, deps)),
  );
}
