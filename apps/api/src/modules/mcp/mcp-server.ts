import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { PoolRound } from '@myclash/types/tournament-format';
import type { EventAuthzDeps } from '../../common/auth/event-authz';
import type { BoutWritesService } from '../bout-writes/bout-writes.service';
import type { EventsService } from '../events/events.service';
import type { FightersService } from '../fighters/fighters.service';
import type { MatchPlacementService } from '../matches/match-placement.service';
import type { MatchesService } from '../matches/matches.service';
import type { MeEventsService } from '../me/me-events.service';
import type { OrganizerAIAssistantService } from '../organizer-ai-assistant/organizer-ai-assistant.service';
import type { PublicScheduleService } from '../persons/public-schedule.service';
import type { PoolStandingsService } from '../pool-standings/pool-standings.service';
import type { AssignmentBoardService } from '../referees/assignment-board.service';
import type { QualificationsService } from '../referees/qualifications.service';
import type { RefereeLockService } from '../referees/referee-lock.service';
import type { AssignmentsService } from '../registrations/assignments.service';
import type { SelectableRulesetsService } from '../rulesets/selectable-rulesets.service';
import type { ScheduleGridService } from '../schedule/schedule-grid.service';
import type { TeamCompositionService } from '../teams/team-composition.service';
import type { TeamDrawService } from '../teams/team-draw.service';
import type { TeamRostersService } from '../teams/team-rosters.service';
import type { TeamStatusService } from '../teams/team-status.service';
import type { TeamsService } from '../teams/teams.service';
import type { TournamentQueryToolsService } from '../tournament-query/tournament-query.tools.service';
import { registerChatApplyTools } from './tools/apply-draft';
import { applyRefereeAssignment } from './tools/apply-referee-assignment';
import { registerAutoAssignDraft } from './tools/auto-assign-draft';
import { registerDraftEvent } from './tools/draft-event';
import { registerDraftTools } from './tools/draft-tools';
import { registerEventDrafts } from './tools/event-drafts';
import { eventInfo } from './tools/event-info';
import { registerEventPeople } from './tools/event-people';
import { registerEventReferees } from './tools/event-referees';
import { eventSchedule } from './tools/event-schedule';
import { registerHelpTools } from './tools/help-tools';
import { registerLiceDrafts } from './tools/lice-drafts';
import { registerPeopleDrafts } from './tools/people-drafts';
import { registerPoolCrewDraft } from './tools/pool-crew-draft';
import { registerPoolRoundDraw } from './tools/pool-round-draw-draft';
import { registerPoolRoundDrafts } from './tools/pool-round-drafts';
import { registerRefereeLockDrafts } from './tools/referee-lock-drafts';
import { registerRefereeRosterDraft } from './tools/referee-roster-draft';
import { registerRegistrationDrafts } from './tools/registration-drafts';
import { registerRemovalDrafts } from './tools/registration-removal-drafts';
import { registerTeamTools } from './tools/team-tools';
import { registerTournamentDrafts } from './tools/tournament-drafts';
import { registerVenueDrafts } from './tools/venue-drafts';
import { answer, confirmation, slug } from './tools/mcp-answer';
import { previewRefereeAssignment } from './tools/preview-referee-assignment';
import { registerOrganiserTools } from './tools/tournament-query';
import { tournamentStandings } from './tools/tournament-standings';
import { myEvents } from './tools/my-events';
import { myFightHistory } from './tools/my-fight-history';
import { mySchedule } from './tools/my-schedule';
import { myStats } from './tools/my-stats';
import { myUpcoming } from './tools/my-upcoming';
import { myWorkshops } from './tools/my-workshops';
import { whoami } from './tools/whoami';

/** The person a connector token names, as McpDoorGuard verified it. */
export interface McpCaller {
  userId: string;
  email: string | null;
  /** The OAuth client the token was issued to. */
  clientId: string;
}

/** The services the tools read. */
export interface McpToolDeps extends EventAuthzDeps {
  meEvents: MeEventsService;
  fighters: FightersService;
  schedule: PublicScheduleService;
  events: EventsService;
  scheduleGrid: ScheduleGridService;
  poolStandings: PoolStandingsService;
  queryTools: TournamentQueryToolsService;
  matches: MatchesService;
  refereeBoard: AssignmentBoardService;
  qualifications: QualificationsService;
  /** The lock of the referees: a lock's draft asks its checks, and never its writes. */
  refereeLock: RefereeLockService;
  /**
   * Seals a write preview's or a draft's confirmation; null when the server has no secret (the
   * writes and the draft tools fail).
   */
  confirmKey: Buffer | null;
  /** The drafts Claude saves, applies and rejects in the chat (slice 4b, ruling 1045). */
  assistant: OrganizerAIAssistantService;
  /** The one placement owner: a schedule draft's placements are checked by it, never written. */
  placement: MatchPlacementService;
  /** `DOMAIN`; null when unset. The help tools answer the organiser guide's address from it. */
  domain: string | null;
  /** The rulesets a Tournament may use, as the ruleset pickers list them (`list_rulesets`). */
  rulesets: SelectableRulesetsService;
  /** "Unassign from"'s owner: a removal draft asks its checks (`checkOnly`), and never its write. */
  assignments: AssignmentsService;
  /** The pool rounds' owner: a round's draft asks its checks, and never its writes. */
  boutWrites: BoutWritesService;
  /** The Teams list's owner, and the save of several teams: a draft asks its check, never its write. */
  teams: TeamsService;
  teamRosters: TeamRostersService;
  /** Their draw, whether one is out, and their ratings: a draft asks a check, never a write. */
  teamDraw: TeamDrawService;
  teamStatus: TeamStatusService;
  teamComposition: TeamCompositionService;
}

/** The version of the tool set Claude sees in `serverInfo`. Raise it when a tool changes. */
const MCP_SERVER_VERSION = '1.20.0';

/**
 * One MCP server for one request (the door is stateless), with the caller already fixed: no tool
 * takes a person from the model.
 */
export function buildMcpServer(caller: McpCaller, deps: McpToolDeps): McpServer {
  const server = new McpServer({ name: 'myclash', version: MCP_SERVER_VERSION });
  server.registerTool(
    'whoami',
    {
      description:
        'The MyClash account this connector is signed in as, and the Events where the person ' +
        'fights, referees, teaches or attends a Workshop, and those they organise ("organiser": ' +
        'every Event, test ones included, of a club where they are an editor or above).',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => answer('whoami', () => whoami(caller, deps)),
  );
  registerMyTools(server, caller, deps);
  registerMyRecordTools(server, caller, deps);
  registerEventTools(server, caller, deps);
  registerEventPeople(server, caller, deps);
  registerEventReferees(server, caller, deps);
  registerOrganiserTools(server, caller, deps);
  registerRefereeWriteTools(server, caller, deps);
  registerDraftTools(server, caller, deps);
  registerDraftEvent(server, caller, deps);
  registerEventDrafts(server, caller, deps);
  registerLiceDrafts(server, caller, deps);
  registerVenueDrafts(server, caller, deps);
  registerTournamentDrafts(server, caller, deps);
  registerPeopleDrafts(server, caller, deps);
  registerRegistrationDrafts(server, caller, deps);
  registerRemovalDrafts(server, caller, deps);
  registerPoolRoundDrafts(server, caller, deps);
  registerPoolRoundDraw(server, caller, deps);
  registerRefereeRosterDraft(server, caller, deps);
  registerPoolCrewDraft(server, caller, deps);
  registerAutoAssignDraft(server, caller, deps);
  registerRefereeLockDrafts(server, caller, deps);
  registerTeamTools(server, caller, deps);
  registerChatApplyTools(server, caller, deps);
  registerHelpTools(server, caller, deps);
  return server;
}

/** Preview → yes → apply for one referee on one Match (slice 4a). */
function registerRefereeWriteTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'preview_referee_assignment',
    {
      description:
        'Preview putting a referee on one Match in a role, in place of whoever holds it, or ' +
        'taking the holder off (`referee`: null). Names the Match by the Event slug (`event`), ' +
        'the Tournament slug (`tournament`) and its round code (`match`, e.g. LSW-P2-M04, as ' +
        'event_schedule shows it); the role by its name; the referee by full name. Changes ' +
        'nothing: it answers the change, the crew before and after (the other roles keep who ' +
        'holds them), every warning, a `notice` when MyClash cannot check every Fighter of a ' +
        'team there, and a `confirmation` for apply_referee_assignment. A role that no place of ' +
        "the Match's Pool or round takes under the Tournament's Staffing settings is refused: " +
        'say so, and that the organiser can change the Staffing settings. For the ' +
        "Event's organisers (editor or above).",
      inputSchema: {
        event: slug,
        tournament: slug,
        match: z.string().min(1).max(100),
        role: z.string().min(1).max(200),
        referee: z.string().min(1).max(200).nullable(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    (input) =>
      answer('preview_referee_assignment', () => previewRefereeAssignment(input, caller, deps)),
  );
  server.registerTool(
    'apply_referee_assignment',
    {
      description:
        'Apply exactly the change preview_referee_assignment showed, and nothing else. Call it ' +
        'only after the person saw that preview and said yes. Takes nothing but its ' +
        '`confirmation` (good for ten minutes, for the same person and app). It checks ' +
        'everything again, and refuses when the referees of the Match changed since the ' +
        'preview: then preview again.',
      inputSchema: { confirmation },
      annotations: {
        readOnlyHint: false,
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (input) =>
      answer('apply_referee_assignment', () =>
        applyRefereeAssignment(input.confirmation, caller, deps),
      ),
  );
}

/**
 * The cap of `my_upcoming`. The schema owns it: the SDK refuses a value outside it before the tool
 * runs, so the tool function only applies the default.
 */
const upcomingLimit = z.number().int().min(1).max(50).optional();

/** The cap of `my_fight_history`: the career keeps its newest ten bouts, so ten is all there is. */
const fightHistoryLimit = z.number().int().min(1).max(10).optional();

function registerMyTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'my_events',
    {
      description:
        'The Events the signed-in person is part of, with their roles, Tournaments, referee ' +
        'duties and the Workshops they teach, and the Events they organise (role "organiser": ' +
        'every Event, test ones included, of a club where they are an editor or above, with all ' +
        'its Tournaments). At a test Event only the organiser role is known: `registered` is ' +
        'false there and no duty is listed, so read their bouts with my_schedule. ' +
        'A Tournament with a `team` is one the person ' +
        'plays as a member of a team: say "your team" (`position` is their numbered seat, null ' +
        'for a Reserve) and give no personal stats for it.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => answer('my_events', () => myEvents(caller, deps)),
  );
  server.registerTool(
    'my_upcoming',
    {
      description:
        "The signed-in person's next bouts and referee duties, soonest first. A bout with a " +
        '`team` is a Match of the person\'s team: say "your team". ' +
        '`limit` is 1 to 50 (default 20). `partial: true` means an Event could not be read and ' +
        'its items are missing; `note` says so, to pass on.',
      inputSchema: { limit: upcomingLimit },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ limit }) => answer('my_upcoming', () => myUpcoming(caller, deps, limit)),
  );
  server.registerTool(
    'my_schedule',
    {
      description:
        "The signed-in person's own bouts, referee duties and Workshops at one Event, named by " +
        'its slug (`event`, from my_events). Each Workshop says whether they teach or attend it ' +
        '(`role`). A bout with a `team` is a Match of the person\'s team: say "your team"; ' +
        "its `result` and `score.mine` are the team's, not the person's own. A bout fought as a " +
        'series of duels carries `duels`: its `score` is the duels won, or, while it runs, the ' +
        'points of the duel on the piste (`duels.running` names it). ' +
        'Times are UTC ISO; `event.timezone` is the ' +
        "Event's own zone. Refuses an Event the person is not on the roster of.",
      inputSchema: { event: z.string().min(1).max(200) },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ event }) => answer('my_schedule', () => mySchedule(event, caller, deps)),
  );
}

/** The fighter, referee and Workshop reads of the personal space. */
function registerMyRecordTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'my_stats',
    {
      description:
        "The signed-in person's fighter and referee numbers: bouts, wins, losses, draws, per " +
        'weapon, current streak, referee totals and HEMA Ratings. Refuses an account with no ' +
        'fighter profile.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => answer('my_stats', () => myStats(caller, deps)),
  );
  server.registerTool(
    'my_fight_history',
    {
      description:
        "The signed-in person's newest completed bouts, with the Event, Tournament, result and " +
        'score. `limit` is 1 to 10 (default 10). Refuses an account with no fighter profile.',
      inputSchema: { limit: fightHistoryLimit },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ limit }) => answer('my_fight_history', () => myFightHistory(caller, deps, limit)),
  );
  server.registerTool(
    'my_workshops',
    {
      description:
        'The Workshops the signed-in person teaches (with session counts) and the ones they ' +
        'attend, by name, time and place.',
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => answer('my_workshops', () => myWorkshops(caller, deps)),
  );
}

/** The cap of `event_schedule`; the schema owns it, as for `my_upcoming`. */
const scheduleLimit = z.number().int().min(1).max(50).optional();

/** What the public Event pages show anyone allowed to see the Event, by slug. */
function registerEventTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'event_info',
    {
      description:
        "An Event's dates, place, status, its pistes by name (in the board's order) and the " +
        'Tournaments the person can see (a member of the club sees the draft ones too), named by ' +
        "the Event's slug (`event`, from my_events). Each Tournament has its status, its `kind` " +
        "(individual or team, with `teamSize`), its `format` (the card's name, or Custom, and its " +
        'parts; null when MyClash cannot read it), its ruleset code and version, `maxEntrants` and ' +
        '`maxWaitlist` (null: no cap) and its colour; a `name` MyClash cannot show is null (use ' +
        'the slug). Times are UTC ISO; `timezone` is the ' +
        "Event's own zone.",
      inputSchema: { event: slug },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ event }) => answer('event_info', () => eventInfo(event, caller, deps)),
  );
  server.registerTool(
    'tournament_standings',
    {
      description:
        "A Tournament's pool tables (rank, fighter, club, the ruleset's numbers) and bracket " +
        'rounds, named by the Event slug (`event`) and the Tournament slug (`tournament`, from ' +
        'event_info). A Swiss Tournament lists no round standings: only `swiss`, that it runs ' +
        'Swiss and how many rounds are done. A bout fought as a series of duels carries ' +
        '`duels`: its `score` is the duels won, or, while it runs, the points of the duel on the ' +
        'piste (`duels.running` names it). A Tournament of two or three pool rounds shows one ' +
        'round: `round` (1 to 3), else the round being fought or the last drawn; `poolRound` ' +
        "says which. In a round with levels, each Pool's `tier` says Upper or Lower. A " +
        "Pool's `status` is not_started until one of its bouts starts, then in_progress, then " +
        'completed. A draft ' +
        'Tournament shows no Pools and no bracket until it is published, and `note` says so: ' +
        'find_matches gives its bouts, if its organiser lets you ask. Refuses a Tournament the person cannot see.',
      inputSchema: {
        event: slug,
        tournament: slug,
        round: z.number().int().min(1).max(3).optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ event, tournament, round }) =>
      answer('tournament_standings', () =>
        tournamentStandings(event, tournament, caller, deps, round as PoolRound | undefined),
      ),
  );
  registerEventScheduleTool(server, caller, deps);
}

/** The Event's bouts, filtered and capped: a busy Event has hundreds. */
function registerEventScheduleTool(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'event_schedule',
    {
      description:
        "An Event's public bouts, soonest first, with piste (lice), Tournament, round and " +
        "fighters. Times are UTC ISO; `timezone` is the Event's own zone. Filter by " +
        "`tournament` (slug) and/or `day` (YYYY-MM-DD, the Event's own day); bouts " +
        'with no start time come last and match no `day`. `limit` is 1 to 50 (default 20); ' +
        '`total` counts the bouts before the cap.',
      inputSchema: {
        event: slug,
        tournament: slug.optional(),
        day: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
        limit: scheduleLimit,
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    ({ event, ...filters }) =>
      answer('event_schedule', () => eventSchedule(event, filters, caller, deps)),
  );
}
