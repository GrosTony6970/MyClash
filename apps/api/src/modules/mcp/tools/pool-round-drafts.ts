/**
 * pool-round-drafts.ts — Claude's draft of pool round 2 or 3 prepared (slice S7; rulings 1049, 1050,
 * 1062.3). Marie says "prepare round 2 in four Pools". The tool asks the owner what it would do, with no
 * write, saves ONE draft of the answer and says it in words with a confirmation (`saveDraft`). Her "yes"
 * is `apply_draft`.
 */
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { PoolRound } from '@myclash/types/tournament-format';
import { z } from 'zod';
import { prepareRoundAction } from '../../organizer-ai-assistant/pool-round-prepare-action';
import { prepareRoundSchema, type PrepareRoundDto } from '../../phases/pool-rounds/pool-rounds.dto';
import type { PrepareCheck } from '../../phases/pool-rounds/round-checks';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  saveDraft,
  TOURNAMENT_DRAFT_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { roundGate, roundRefusal } from './pool-round-gate';

export interface DraftRoundPrepareArgs extends PrepareRoundDto {
  event: string;
  tournament: string;
  round: number;
}

/** `draft_pool_round_prepare`: the Pools of a later pool round, with nobody in them, as one draft. */
export async function draftPoolRoundPrepare(
  { event, tournament: tournamentSlug, round: asked, ...ask }: DraftRoundPrepareArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const ready = await roundGate({ event, tournament: tournamentSlug }, caller, deps);
  if (isRefusal(ready)) return ready;
  const { gate, tournament } = ready;
  const round = asked as PoolRound;
  const { boutWrites } = deps;
  let check: PrepareCheck;
  try {
    check = await boutWrites.checkPrepareRound(tournament.id, round, ask);
  } catch (error) {
    return roundRefusal(error, {
      round_already_drawn:
        `Pool round ${round} is drawn already, so it is not prepared again. To draw it anew into its ` +
        'Pools, or to make other Pools, go to the Pools page of MyClash.',
    });
  }
  return saveDraft(gate, [prepareRoundAction(tournament, round, ask, check)], caller, deps);
}

/** The round and its sizes, as both tools take them. At most one of a number of Pools and a size. */
export const roundInput = {
  event: slug,
  tournament: slug,
  round: z.number().int().min(2).max(3),
  poolCount: prepareRoundSchema.shape.poolCount,
  targetSize: prepareRoundSchema.shape.targetSize,
  lower: prepareRoundSchema.shape.lower,
};
export const ONE_SIZE = { message: 'A number of Pools or a Pool size, not both' };
export const oneSize = (a: { poolCount?: number; targetSize?: number }) =>
  a.poolCount === undefined || a.targetSize === undefined;

export function registerPoolRoundDrafts(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_pool_round_prepare',
    {
      description:
        'Draft pool round 2 or 3 of a Tournament prepared before the round before it ends: its Pools ' +
        "and their bouts, with nobody in them, so that they get pistes and times. `event` is the Event's " +
        "web address and `tournament` the Tournament's (from event_info, whose `format` says how many " +
        'pool rounds it has). `poolCount`, or `targetSize` (3 to 12 to a Pool), not both; neither: Pools ' +
        'of about eight. In a round with an Upper and a Lower level the pair sizes the Upper Pools, and ' +
        '`lower` the Lower ones. Tell the person how many go on (`fighters`; teams when `teams` is ' +
        'true), each Pool by its `name` with its `size` (seats) and its level (`tier`), and that nobody ' +
        'is in them until the draw. One more in `fighters` than seats: that one is alone in the Lower ' +
        'level, with no Pool. `preparedPools` null: the round was not prepared, and no bout has a time ' +
        'yet. Else it has that many Pools already: those that stay keep their pistes, times and referees, ' +
        'and you say what the change costs, each only when there is some: the Pools that go ' +
        '(`poolsGone`, by the name and level they have today: a Pool that stays may take that name), ' +
        'the bouts that go and had a time or a piste (`placedBoutsGone`), and the new bouts, which have ' +
        'none (`newBoutsWithoutTime`). `renumbers`: the round after it is prepared too, and its Pools ' +
        'take new numbers. Refused for a round that is drawn. Once it is applied, find_matches with a ' +
        "Pool's name in `pool` gives its bouts' codes, and draft_match_schedule places them, 50 at most " +
        'in one draft.' +
        TOURNAMENT_DRAFT_NEXT,
      inputSchema: z.object(roundInput).refine(oneSize, ONE_SIZE),
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_pool_round_prepare', () => draftPoolRoundPrepare(input, caller, deps)),
  );
}
