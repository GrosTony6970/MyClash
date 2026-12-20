/**
 * pool-round-draw-draft.ts — Claude's draft of the draw of pool round 2 or 3 (slice S7; rulings 1049,
 * 1050, 1062.4 to 1062.8). Marie says "draw round 2". The tool asks the owner what the draw would do, with
 * no write, saves ONE draft of the answer and says it in words with a confirmation (`saveDraft`). Her
 * "yes" is `apply_draft`.
 *
 * The order: the gates; a team Tournament asked to keep clubs apart; the round as it stands (drawn and no
 * `again`, `again` and not drawn, sizes for a round that has its Pools); then the owner's check, the ties
 * answered by name (`pool-round-ties.ts`). A draw again starts from the choices of the last draw (ruling
 * 1436: at random, only those a correction moves change Pool).
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PoolRound } from '@myclash/types/tournament-format';
import { z } from 'zod';
import {
  drawRoundAction,
  readableDrawRound,
} from '../../organizer-ai-assistant/pool-round-draw-action';
import type { RoundTournament } from '../../organizer-ai-assistant/pool-round-action';
import {
  formatOfTournament,
  isDrawn,
  phaseOfRound,
  poolPhasesOf,
  type PoolPhase,
} from '../../phases/pool-phases';
import {
  drawRoundSchema,
  type DrawRoundDto,
  type PrepareRoundDto,
} from '../../phases/pool-rounds/pool-rounds.dto';
import type { DrawCheck } from '../../phases/pool-rounds/round-checks';
import { roundHasTiers } from '../../phases/pool-rounds/round-field';
import { drawRecordOf } from '../../phases/pool-rounds/round-states';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  saveDraft,
  TOURNAMENT_DRAFT_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, type McpRefusal } from './mcp-answer';
import { ONE_SIZE, oneSize, roundGate, roundInput, roundRefusal } from './pool-round-gate';
import { checkWithPicks, type GoesOn } from './pool-round-ties';

export interface DraftRoundDrawArgs extends PrepareRoundDto, GoesOn {
  event: string;
  tournament: string;
  round: number;
  how?: DrawRoundDto['how'];
  keepMetApart?: boolean;
  keepClubsApart?: boolean;
  again?: boolean;
}

/** What the round as it stands refuses, before the owner is asked; null: the draw may be asked. */
function standingRefusal(
  phase: PoolPhase | undefined,
  round: PoolRound,
  args: DraftRoundDrawArgs,
): McpRefusal | null {
  const drawn = phase !== undefined && isDrawn(phase);
  if (drawn && !args.again) {
    return {
      refusal:
        `Pool round ${round} is drawn already. Ask the person if they want it drawn anew; then call ` +
        'again with `again`: true. Seats changed by hand since would be lost.',
    };
  }
  if (!drawn && args.again) {
    return { refusal: `Pool round ${round} is not drawn yet: call again without \`again\`.` };
  }
  const sized = args.poolCount ?? args.targetSize ?? args.lower;
  if (!phase || sized === undefined) return null;
  return {
    refusal:
      `Pool round ${round} has its Pools already, and a draw fills those: it takes no size. ` +
      (drawn
        ? 'To make others, delete the round on the Pools page of MyClash first.'
        : 'Prepare it again first with draft_pool_round_prepare, then draw it.'),
  };
}

/** The owner's refusals this tool words itself, by code. */
const refusalsOf = (round: PoolRound, drawn: boolean): Readonly<Record<string, string>> => ({
  round_already_drawn: `Pool round ${round} was drawn just now. Ask for the draft again.`,
  round_not_drawn: `Pool round ${round} is not drawn any more. Ask for the draft again.`,
  tie_pick_stale: `The results before pool round ${round} changed just now. Ask for the draft again.`,
  draw_leaves_no_pool:
    `Pool round ${round}, or its Upper level, would have no Pool: a Pool needs at least 2. Check who is ` +
    'still in, and how many go on in the format of the Tournament.',
  round_tiers_not_prepared:
    `The Pools of pool round ${round} do not fit its levels. ` +
    (drawn
      ? 'Delete the round on the Pools page of MyClash first; then it can be prepared and drawn.'
      : 'Prepare it again first with draft_pool_round_prepare, then draw it.'),
  scored_bouts_would_be_discarded:
    `A bout of pool round ${round} has started, ended or been forfeited, and a draft never draws over ` +
    "it. The club's owner can do that on the Pools page of MyClash.",
});

/** The draw's request: what is given, else the last draw's choices, else the Pools page's. */
function requestOf(
  args: DraftRoundDrawArgs,
  phase: PoolPhase | undefined,
  teams: boolean,
): DrawRoundDto {
  const stored = drawRecordOf(args.again ? phase : undefined);
  const { poolCount, targetSize, lower } = args;
  return {
    how: args.how ?? (stored.how as DrawRoundDto['how'] | null) ?? 'balanced',
    keepMetApart: args.keepMetApart ?? stored.keepMetApart ?? true,
    // A team has no club (ruling 1433).
    keepClubsApart: teams ? false : (args.keepClubsApart ?? stored.keepClubsApart ?? true),
    ...(poolCount === undefined ? {} : { poolCount }),
    ...(targetSize === undefined ? {} : { targetSize }),
    ...(lower === undefined ? {} : { lower }),
    // The string as it was read: a Date would drop its microseconds.
    ...(args.again && phase?.drawnAt ? { again: { drawnAt: phase.drawnAt } } : {}),
  };
}

/** What a name that enters a bout does to its referee (ADR-016, 2026-12-13). */
const REFEREES =
  'If somebody who now fights was to referee at that time, MyClash takes them off that duty within ' +
  "seconds, puts the best free referee in, or nobody when none is free, and tells the Event's admins. " +
  'For a bout that has no time yet, such a clash only shows in red on the Referees page. A duty that ' +
  'has already started stays as it is, and the admins are told.';

/** Asks the owner, with the names given for the ties: its answer and the whole request, or why not. */
async function checked(
  tournament: RoundTournament,
  round: PoolRound,
  args: DraftRoundDrawArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<{ ask: DrawRoundDto; check: DrawCheck } | McpRefusal> {
  const db = deps.supabase.service;
  const { boutWrites } = deps;
  const teams = tournament.entrantKind === 'team';
  const phase = phaseOfRound(await poolPhasesOf(db, tournament.id), round);
  const standing = standingRefusal(phase, round, args);
  if (standing) return standing;
  const ask = requestOf(args, phase, teams);
  const withPicks = (tiePicks?: string[][]) => (tiePicks ? { ...ask, tiePicks } : ask);
  try {
    const levels = roundHasTiers(await formatOfTournament(db, tournament.id), round);
    const found = await checkWithPicks(
      (picks) => boutWrites.checkDrawRound(tournament.id, round, withPicks(picks), caller.userId),
      args,
      { teams, levels },
    );
    return isRefusal(found) ? found : { ask: withPicks(found.tiePicks), check: found.check };
  } catch (error) {
    return roundRefusal(error, refusalsOf(round, args.again === true));
  }
}

/** `draft_pool_round_draw`: who goes on into a later pool round, and its Pools, as one draft. */
export async function draftPoolRoundDraw(
  args: DraftRoundDrawArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const ready = await roundGate(args, caller, deps);
  if (isRefusal(ready)) return ready;
  const { gate, tournament } = ready;
  if (tournament.entrantKind === 'team' && args.keepClubsApart) {
    return { refusal: 'A team has no club: call again without `keepClubsApart`.' };
  }
  const round = args.round as PoolRound;
  const found = await checked(tournament, round, args, caller, deps);
  if (isRefusal(found)) return found;
  const action = drawRoundAction(tournament, round, found.ask, found.check);
  const saved = await saveDraft(gate, [action], caller, deps);
  const words = readableDrawRound(action);
  const moves = words.kind === 'draw_pool_round' && words.mayMoveReferees;
  return isRefusal(saved) || !moves ? saved : { ...saved, note: REFEREES };
}

/** Plain capped strings, as the lists of people of the other tools. */
const named = z
  .array(z.object({ name: z.string().min(1).max(200), club: z.string().max(300).optional() }))
  .min(1)
  .max(500)
  .optional();

const DESCRIPTION =
  'Draft the draw of pool round 2 or 3 of a Tournament, once every bout of the round before is ' +
  "finished: the results say who goes on, into the round's Pools. `event` is the Event's web address " +
  "and `tournament` the Tournament's (from event_info). `how` the Pools are made: balanced (the " +
  'ranking spread over them), by-strength (the best together in the first Pool) or random; ' +
  '`keepMetApart` and `keepClubsApart` keep apart, as far as it can be done, those who met already ' +
  'and those of one club (not for teams). Leave out what the person did not say: balanced and both ' +
  'apart, or, for a draw again, as the last time. A round prepared already keeps its Pools; only for ' +
  'one that is not, `poolCount` or `targetSize`, and `lower` for the Lower Pools, size them. When ' +
  'some are level for the last places it refuses and names them: ask the person who goes on, never ' +
  'choose, and call again with `goesOn` (`name`, and `club` when two share a name), or `goesOnLower` ' +
  'for the Lower level. `again`: true only when the round is drawn and the person wants it drawn ' +
  'anew. Refused once a bout of the round has started, ended or been forfeited. Tell the person who ' +
  'goes on, in order (`goOn`, and `goOnLower` into the Lower level; one alone there has no Pool and ' +
  'no bout; somebody given with a `club`, null for no club, shares their name with another: say it), ' +
  'the Pools by `name` with `size` (seats) and `tier`, and how they are made. Somebody there with no ' +
  '`name`, two entries alike, or a Pool with no `name`: MyClash cannot show them or tell them apart ' +
  'here; say so, and tell the person to look on the Pools page. Then, each only when it ' +
  'is so: `prepared` false: no bout has a time or a piste yet; the Pools that go (`poolsGone`, by ' +
  'the name and level they have today: a Pool that stays may take that name); the bouts that go and ' +
  'had a time or a piste (`placedBoutsGone`); the referee duties that go with those Pools and bouts ' +
  '(`dutiesGone`); the new bouts, which have none ' +
  '(`newBoutsWithoutTime`); `renumbers`: the round after it is prepared, and its Pools take new ' +
  'numbers; `again`: seats changed by hand since the last draw are lost; `told`: each Fighter of the ' +
  'round before who is still in (each member of such a team) and has an account gets a message, their ' +
  'Pool or their place, and on a draw again only those it moves; `told` false: no Fighter does (no ' +
  'member of a team), the Tournament is not public; and the ' +
  '`note` on the referees. Who sits in which Pool is drawn at the yes: then read the Pools with ' +
  'tournament_standings (`round`), and tell the person to look at the referees in MyClash.';

export function registerPoolRoundDraw(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_pool_round_draw',
    {
      description: DESCRIPTION + TOURNAMENT_DRAFT_NEXT,
      inputSchema: z
        .object({
          ...roundInput,
          how: drawRoundSchema.shape.how.optional(),
          keepMetApart: z.boolean().optional(),
          keepClubsApart: z.boolean().optional(),
          goesOn: named,
          goesOnLower: named,
          again: z.boolean().optional(),
        })
        .refine(oneSize, ONE_SIZE),
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_pool_round_draw', () => draftPoolRoundDraw(input, caller, deps)),
  );
}
