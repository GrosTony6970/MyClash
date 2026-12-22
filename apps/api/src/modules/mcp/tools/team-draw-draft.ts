/**
 * team-draw-draft.ts — `draft_team_draw`, Claude's draft of a Team draw (slice S9; rulings 1078, 1080.10).
 * Marie says "draw the other 18 people at random". The draft says how many teams of what size and who is
 * drawn; who is with whom is dealt after her yes, so nothing here says it. By rating, the teams are shown.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { TEAM_DRAW_MAX_PEOPLE } from '@myclash/types/team-view';
import { z } from 'zod';
import { drawTeamsAction } from '../../organizer-ai-assistant/team-draw-action';
import {
  DRAW_LANGUAGES,
  DRAW_ORDERS,
  type DrawLanguage,
  type DrawOrder,
} from '../../organizer-ai-assistant/team-draw-draft';
import { personWords, type AskedPerson, type PeopleFound } from '../../persons/person-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  draftGate,
  saveDraft,
  TOURNAMENT_DRAFT_END,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { askedPerson, onEvent, teamTournament } from './team-gate';

export interface DraftTeamDrawArgs {
  event: string;
  tournament: string;
  people: AskedPerson[];
  order: DrawOrder;
  language: DrawLanguage;
}

/** Whoever the list names more than once, by name, each once. */
function twiceIn(people: PeopleFound['people']): string[] {
  const found = people.filter((one) => one !== null);
  const again = found.filter(({ id }, at) => found.findIndex((one) => one.id === id) !== at);
  return [...new Set(again.map((one) => personWords(one)))];
}

export async function draftTeamDraw(
  args: DraftTeamDrawArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const ground = await teamTournament(event, args.tournament, caller, deps);
  if (isRefusal(ground)) return ground;
  const { people, problems } = onEvent(ground, args.people, event.name);
  const twice = twiceIn(people);
  if (twice.length > 0)
    problems.push(`In the list twice: ${twice.join(', ')}. Name each person once.`);
  if (problems.length > 0) return { refusal: problems.join(' ') };
  const personIds = people.flatMap((one) => one?.id ?? []);
  const { order, language } = args;
  const ask = { db: deps.supabase.service, owners: deps, eventId: event.id };
  const built = await drawTeamsAction(ask, ground, { personIds, order, language });
  return isRefusal(built) ? built : saveDraft(gate, [built.action], caller, deps);
}

const people = z
  .array(askedPerson)
  .min(2)
  .max(TEAM_DRAW_MAX_PEOPLE, `At most ${TEAM_DRAW_MAX_PEOPLE} people in one Team draw.`);

const DESCRIPTION =
  'Draft a Team draw: people dealt into new teams of a team Tournament; nothing is drawn before the ' +
  'person says yes. Say how many people, how many teams, of what size, at random or by rating, and by ' +
  'name who is drawn, then ask: on yes call apply_draft with the `confirmation`, on no reject_draft, ' +
  'never without their answer. `event` and `tournament` are web addresses (event_info). `people`, 2 to ' +
  '200, are the names the person gave; if they said "the others", read them back first. `order`: random, ' +
  'or byRating (from the best down, spread over the teams); ask when they did not say. `language` names ' +
  'the teams ("Team 1", "Équipe 1"): the one you speak with them. The size is the Tournament\'s: if they ' +
  'ask for another, change it first (draft_tournament_settings). Say `leftOut`, how many stay out of a ' +
  'whole team. At random nobody knows who, nor who is with whom, before the yes: never guess it. ' +
  'byRating: say its `teams`, who stays out, and how many are `unrated` (dealt last, by name). ' +
  '`referee` true: on the referee list, so name them; null: no MyClash profile, so MyClash cannot tell. ' +
  '`rules`: a team that breaks a team rule is made all the same. After the yes, read out `report.teams`: ' +
  'each team `made`, its people by seat, the `rules` it does not meet in their `words`, who is `leftOut`, ' +
  'and `ratingsNotRead` (later: draft_team_ratings_refresh). If that answer is lost, tournament_teams has ' +
  'the teams.';

export function registerTeamDrawDraft(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_team_draw',
    {
      description: DESCRIPTION + TOURNAMENT_DRAFT_END,
      // Strict: a `size` that is asked for is refused, never dropped in silence.
      inputSchema: z.strictObject({
        event: slug,
        tournament: slug,
        people,
        order: z.enum(DRAW_ORDERS),
        language: z.enum(DRAW_LANGUAGES),
      }),
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_team_draw', () => draftTeamDraw(input, caller, deps)),
  );
}
