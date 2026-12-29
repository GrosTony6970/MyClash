/**
 * draft-match-schedule.ts — `draft_match_schedule` (MCP slice 4b, calls T, X). Marie asks Claude
 * to put LSW-P2-M04 on Piste 2 at 14:30 and LSW-P2-M05 on Piste 3 at 14:30; the tool saves ONE
 * draft of one `schedule_match` action per placement.
 *
 * Each Match by its round code in the Tournament, each piste by its name in the Event, each start
 * on the Event's wall clock, stored as the UTC instant. A piste two bouts would hold at once,
 * in the draft or on the board, refuses before the save: a confirmation never leads to a draft
 * Apply refuses at once (call X). Apply checks them all again before it moves any (the board
 * can fill between the draft and Apply), then writes them in one batch.
 */
import { zonedToUtcIso } from '@myclash/time';
import { ConflictException, Logger } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { OUTSIDE_DAY_HOURS_CODE } from '@myclash/types/day-hours';
import { isBoutStarted } from '../../matches/bout-started';
import { eventZone, unknownZoneWarning } from '../../../common/event-clock';
import { pisteByName, readEventPistes, type EventPiste } from '../../lices/lice-by-name';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  type DraftAnswer,
} from './draft-gate';
import { matchByCode, tournamentBouts, type TournamentBouts } from './match-by-code';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { readableTournamentIn, type McpEvent } from './readable-event';

const logger = new Logger('DraftMatchSchedule');

export interface DraftPlacement {
  /** The bout's round code, as the app shows it (`LSW-P2-M04`). */
  match: string;
  /** The piste's name in the Event. */
  piste: string;
  /** `YYYY-MM-DD HH:MM` on the Event's wall clock. */
  start: string;
}

export interface DraftMatchScheduleArgs {
  event: string;
  tournament: string;
  placements: DraftPlacement[];
}

type ScheduleAction = {
  kind: 'schedule_match';
  matchId: string;
  liceId: string;
  scheduledAt: string;
};

/** What every placement is read against: the Tournament's bouts, the Event's pistes and zone. */
interface Board {
  event: McpEvent;
  bouts: TournamentBouts;
  pistes: EventPiste[];
  zone: string;
}

/** A day and a time, one space between: `zonedToUtcIso` checks each. */
const WALL_CLOCK = /^(\S+) (\S+)$/;

/** The start as a UTC instant, read on `zone`'s wall clock; null when it names no time. */
function startInstant(start: string, zone: string): string | null {
  const parts = WALL_CLOCK.exec(start.trim());
  return parts ? zonedToUtcIso(parts[1], parts[2], zone) : null;
}

/** One placement as its `schedule_match` action, or the refusal naming what cannot be read. */
function toAction(placement: DraftPlacement, board: Board): ScheduleAction | McpRefusal {
  const match = matchByCode(board.bouts, placement.match);
  if (isRefusal(match)) return match;
  // The piste by its name in the Event, the one piste-by-name owner's way (review M2). Never by
  // its venue: the draft's words name the piste bare, so two of one name are refused (m-4).
  const piste = pisteByName(board.pistes, placement.piste, board.event.name);
  if (isRefusal(piste)) return piste;
  const scheduledAt = startInstant(placement.start, board.zone);
  if (!scheduledAt) {
    return {
      refusal:
        `MyClash cannot read the start "${placement.start}" of ${placement.match}: give it ` +
        `as YYYY-MM-DD HH:MM on the clock of ${board.event.name}.`,
    };
  }
  return { kind: 'schedule_match', matchId: match.seat.matchId, liceId: piste.id, scheduledAt };
}

/** `draft_match_schedule`: one draft that puts each Match on a piste at a time (call T). */
export async function draftMatchSchedule(
  args: DraftMatchScheduleArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  const found = await readableTournamentIn(event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  const { zone, unknownZone } = eventZone(event.timezone);
  if (unknownZone) logger.warn(unknownZoneWarning(event.id, event.timezone));
  const bouts = await tournamentBouts(deps, found.tournamentId);
  const pistes = await readEventPistes(deps.supabase.service, event.id);
  const board = { event, bouts, pistes, zone };
  const actions: ScheduleAction[] = [];
  for (const placement of args.placements) {
    const action = toAction(placement, board);
    if (isRefusal(action)) return action;
    if (actions.some((a) => a.matchId === action.matchId)) {
      return {
        refusal: `${placement.match} is placed twice: give each Match one place in a draft.`,
      };
    }
    actions.push(action);
  }
  const busy = await busyPisteRefusal(deps, event.id, actions);
  if (busy) return busy;
  return saveDraft(gate, actions, caller, deps);
}

/**
 * The placements, checked together by the one placement owner (`checkOnly`: it writes nothing),
 * against each other and against the board. Its own 409 speaks of a save on the board, so the
 * refusal is this tool's words. Any other throw is the generic failure.
 */
async function busyPisteRefusal(
  deps: McpToolDeps,
  eventId: string,
  actions: readonly ScheduleAction[],
): Promise<McpRefusal | null> {
  const placements = actions.map(({ matchId, liceId, scheduledAt }) => ({
    matchId,
    liceId,
    scheduledAt,
  }));
  try {
    await deps.placement.placeMatches(eventId, placements, { checkOnly: true });
    return null;
  } catch (refused) {
    if (!(refused instanceof ConflictException)) throw refused;
    if (isBoutStarted(refused)) {
      return {
        refusal:
          'A bout in this draft has started, or is over: it keeps its piste and its time. Leave it ' +
          'out of the draft.',
      };
    }
    const facts = refused.getResponse() as { code?: string; message?: string };
    // The owner's sentence says which day, its hours and the bout's: nothing in it is private.
    if (facts.code === OUTSIDE_DAY_HOURS_CODE && facts.message) return { refusal: facts.message };
    return {
      refusal:
        'A piste in this draft is busy at that time: a bout overlaps another one on its piste, ' +
        'in this draft or already in the schedule. Change the time or the piste.',
    };
  }
}

const placement = z.object({
  match: z.string().min(1).max(100),
  piste: z.string().min(1).max(200),
  start: z.string().min(1).max(40),
});

export function registerDraftMatchSchedule(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_match_schedule',
    {
      description:
        "Draft when and where a Tournament's Matches are fought: the Event slug (`event`), the " +
        'Tournament slug (`tournament`) and `placements`, 1 to 50, each a Match by its round ' +
        'code (`match`, as LSW-P2-M04), a piste by its name (`piste`) and a `start` on the ' +
        "Event's own clock as YYYY-MM-DD HH:MM (never UTC). One draft holds them all. Refuses a " +
        'piste that another bout holds at that time, in the draft or in the schedule. A bout of a ' +
        'pool round prepared and not drawn yet, with nobody in it, is placed too: find_matches ' +
        "with the Pool's name in `pool` gives its codes (50 unless you set its `limit`, up to 200)." +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        placements: z.array(placement).min(1).max(50, 'At most 50 placements in one draft.'),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_match_schedule', () => draftMatchSchedule(input, caller, deps)),
  );
}
