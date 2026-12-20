/**
 * draft-tools.ts — Claude's draft tools (MCP slice 4b): each saves ONE assistant draft that the
 * person applies or rejects in the chat (ruling 1045). Every one goes through `draftGate`,
 * refuses what Apply would refuse (call X), and answers through `saveDraft`. `force` is never
 * exposed: a draft never replaces Pools or a bracket. `draft_match_schedule` is
 * `draft-match-schedule.ts`'s, `draft_tournament` `draft-tournament.ts`'s, `draft_bracket`
 * `draft-bracket.ts`'s.
 */
import { BadRequestException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { EntrantKind } from '../../events/tournament-kind';
import { generatePoolsSchema } from '../../phases/dto/phases.dto';
import { poolPhasesOf } from '../../phases/pool-phases';
import { POOL_TARGET_DEFAULT, type TournamentFormat } from '@myclash/types/tournament-format';
import { teamDrawOf, type TeamSpread } from '../../phases/team-pool-draw';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  TEAM_RULES_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { registerDraftBracket } from './draft-bracket';
import { registerDraftMatchSchedule } from './draft-match-schedule';
import { registerDraftTournament } from './draft-tournament';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { formatFor, tournamentKind } from './draft-tournament-reads';
import { readableTournamentIn } from './readable-event';

export interface DraftPoolsArgs {
  event: string;
  tournament: string;
  poolCount?: number;
  targetSize?: number;
  schoolSeparation?: boolean;
  skillBalance?: boolean;
  /** A team Tournament's spread of its teams over the Pools (ruling 971); required there. */
  teamSpread?: TeamSpread;
}

/**
 * The Pools a Tournament of `kind` refuses, in Generate Pools' words (`teamDrawOf`, the one
 * judge): a team Tournament needs a spread and takes no club or skill spread; an individual one
 * takes no team spread. The draw itself is Apply's: only the refusal is read here.
 */
function poolsKindRefusal(kind: EntrantKind, args: DraftPoolsArgs): McpRefusal | null {
  try {
    teamDrawOf(
      kind,
      {
        teamSpread: args.teamSpread,
        enforceSchoolSeparation: args.schoolSeparation,
        enforceSkillBalance: args.skillBalance,
      },
      () => 0,
    );
    return null;
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    return { refusal: `MyClash cannot draft these Pools: ${refused.message}` };
  }
}

/** `draft_pools`: Pools for a Tournament that has none yet. */
export async function draftPools(
  args: DraftPoolsArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const found = await readableTournamentIn(gate.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  if ((await poolPhasesOf(deps.supabase.service, found.tournamentId)).length > 0) {
    return {
      refusal: `The Tournament "${args.tournament}" already has Pools. Change them in MyClash.`,
    };
  }
  const kindRefused = poolsKindRefusal(await tournamentKind(deps, found.tournamentId), args);
  if (kindRefused) return kindRefused;
  const format = await formatFor(deps, found.tournamentId, () => 'pool');
  if (isRefusal(format)) return format;
  // Neither number: the format's Pool size, else the Pools page's (ruling 1062.11).
  const unsized = args.poolCount === undefined && args.targetSize === undefined;
  const targetSize = unsized ? (format.poolSize ?? POOL_TARGET_DEFAULT) : args.targetSize;
  const action = {
    kind: 'generate_pools',
    tournamentId: found.tournamentId,
    ...(args.poolCount === undefined ? {} : { poolCount: args.poolCount }),
    ...(targetSize === undefined ? {} : { targetSize }),
    ...(args.schoolSeparation === undefined
      ? {}
      : { enforceSchoolSeparation: args.schoolSeparation }),
    ...(args.skillBalance === undefined ? {} : { enforceSkillBalance: args.skillBalance }),
    ...(args.teamSpread === undefined ? {} : { teamSpread: args.teamSpread }),
  };
  const saved = await saveDraft(gate, [action], caller, deps);
  // Generate Pools makes round 1 (S2 part 2): the later rounds have their own two drafts (S7).
  if (isRefusal(saved) || format.poolRounds === 1) return saved;
  return {
    ...saved,
    note:
      'This draft makes pool round 1. The format has later pool rounds: prepare each with ' +
      'draft_pool_round_prepare, even before the round before ends, and draw it with ' +
      'draft_pool_round_draw once that round is over; or do both on the Pools page of MyClash.' +
      levelsNote(format),
  };
}

/** " Rounds 2 and 3 have Upper and Lower Pools.": the later rounds with levels (S2 part 3). */
function levelsNote(format: TournamentFormat): string {
  const rounds = format.cuts.flatMap((cut, index) => (cut.tiers ? [index + 2] : []));
  if (rounds.length === 0) return '';
  if (rounds.length === 1) return ` Round ${rounds[0]} has Upper and Lower Pools.`;
  return ` Rounds ${rounds.join(' and ')} have Upper and Lower Pools.`;
}

const poolsInput = z
  .object({
    event: slug,
    tournament: slug,
    poolCount: generatePoolsSchema.shape.poolCount,
    targetSize: generatePoolsSchema.shape.targetSize,
    schoolSeparation: generatePoolsSchema.shape.enforceSchoolSeparation,
    skillBalance: generatePoolsSchema.shape.enforceSkillBalance,
    teamSpread: generatePoolsSchema.shape.teamSpread,
  })
  // Not both: Generate Pools would use poolCount and ignore the size the draft shows.
  .refine((a) => a.poolCount === undefined || a.targetSize === undefined, {
    message: 'Give poolCount or targetSize, not both.',
  });

export function registerDraftTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  registerDraftTournament(server, caller, deps);
  server.registerTool(
    'draft_pools',
    {
      description:
        "Draft a Tournament's Pools: the Event slug (`event`), the Tournament slug " +
        '(`tournament`), and `poolCount` or `targetSize` (fighters per Pool, 3 to 12), not both; ' +
        "with neither, the Pool size of the Tournament's format, else 8. " +
        '`schoolSeparation` keeps clubs apart, `skillBalance` spreads the ratings. A team ' +
        'Tournament instead needs `teamSpread`: seed, rating (the average rating of its named ' +
        'seat-holders) or random, and takes neither of those two. ' +
        'Refuses a Tournament that already has Pools, and one whose format has none. It makes ' +
        'pool round 1: a Tournament of two or three pool rounds prepares and draws the later ' +
        'ones with draft_pool_round_prepare and draft_pool_round_draw, or on its Pools page; the ' +
        'answer says so in `note`.' +
        TEAM_RULES_NEXT +
        DRAFT_NEXT,
      inputSchema: poolsInput,
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_pools', () => draftPools(input, caller, deps)),
  );
  registerDraftBracket(server, caller, deps);
  registerDraftMatchSchedule(server, caller, deps);
}
