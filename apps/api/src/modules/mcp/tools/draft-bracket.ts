/**
 * draft-bracket.ts — `draft_bracket`, Claude's draft of a Tournament's bracket (MCP slice 4b): moved
 * out of `draft-tools.ts`, whose header says what every draft tool does.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { bracketTypeOf } from '@myclash/types/tournament-format';
import type { EntrantKind } from '../../events/tournament-kind';
import { generateBracketSchema } from '../../phases/dto/phases.dto';
import { buildBracketShape, refuseBracketAboveEntrants } from '../../phases/bracket-shape';
import { countBracketEntrants } from '../../phases/entrant-reads';
import { existingPhase } from '../../phases/existing-phase';
import { formatOfTournament } from '../../phases/pool-phases';
import { isFormatDamaged } from '../../phases/format-damaged';
import { assertTeamBracketType } from '../../phases/team-bracket-ranking';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  TEAM_RULES_NEXT,
  type DraftAnswer,
} from './draft-gate';
import { tournamentKind } from './draft-tournament-reads';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { readableTournamentIn } from './readable-event';

export interface DraftBracketArgs {
  event: string;
  tournament: string;
  phaseType?: 'single_elim' | 'double_elim';
  qualifyCount?: number;
  bracketSize?: number;
}

/**
 * A bracket Generate Bracket cannot build refuses in the builder's words ("bracketSize (8) must
 * be ≥ fighterCount (16)"). The builder is given the count Generate gives it: the qualify count,
 * else the entrants still in (Auto with a size of 4 and six in is refused here, as at Apply). With
 * neither a count nor a size there is nothing to check: Apply builds for the entrants it reads.
 */
function bracketShapeRefusal(
  fighterCount: number | undefined,
  args: DraftBracketArgs,
): McpRefusal | null {
  if (fighterCount === undefined) return null;
  try {
    buildBracketShape(fighterCount, args);
    return null;
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    return { refusal: `MyClash cannot build this bracket: ${refused.message}.` };
  }
}

/**
 * A bracket a team Tournament refuses, in Generate Bracket's words (`assertTeamBracketType`, the
 * check Apply runs): double elimination.
 */
function bracketKindRefusal(kind: EntrantKind, args: DraftBracketArgs): McpRefusal | null {
  if (kind !== 'team') return null;
  try {
    assertTeamBracketType(args.phaseType ?? 'single_elim');
    return null;
  } catch (refused) {
    if (!(refused instanceof ConflictException)) throw refused;
    return { refusal: `MyClash cannot draft this bracket: ${refused.message}` };
  }
}

/**
 * Ruling 1373, in Generate Bracket's words (`refuseBracketAboveEntrants`, the check Generate runs):
 * a qualify count above the entrants still in, or a size where two byes would meet. The count is
 * the one at draft time: Apply reads it again and asks again. The 400's own period is dropped, so
 * the refusal ends with one.
 */
function bracketEntrantsRefusal(
  kind: EntrantKind,
  args: DraftBracketArgs,
  entrantsIn: number,
): McpRefusal | null {
  try {
    refuseBracketAboveEntrants(args, entrantsIn, kind === 'team' ? 'teams' : 'fighters');
    return null;
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    return { refusal: `MyClash cannot build this bracket: ${refused.message.replace(/\.$/, '')}.` };
  }
}

/** `draft_bracket`: the bracket of a Tournament that has none yet. */
export async function draftBracket(
  args: DraftBracketArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const found = await readableTournamentIn(gate.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  // Either type refuses, as Generate Bracket refuses either without `force`.
  const types = ['single_elim', 'double_elim'] as const;
  if (await existingPhase(deps.supabase.service, found.tournamentId, types)) {
    return {
      refusal: `The Tournament "${args.tournament}" already has a bracket. Change it in MyClash.`,
    };
  }
  // Every check asks with the type Generate takes: the one given, else the format's ending.
  const format = await formatOfTournament(deps.supabase.service, found.tournamentId).catch(
    (error: unknown) => {
      if (isFormatDamaged(error)) return error as ConflictException;
      throw error;
    },
  );
  // A format MyClash cannot read (ruling 84), in its owner's words: Generate would refuse it.
  if (format instanceof ConflictException) return { refusal: format.message };
  const asked = { ...args, phaseType: args.phaseType ?? bracketTypeOf(format) };
  const kind = await tournamentKind(deps, found.tournamentId);
  const kindRefused = bracketKindRefusal(kind, asked);
  if (kindRefused) return kindRefused;
  // The entrants still in, read only when Claude names a count or a size.
  const entrantsIn =
    args.qualifyCount === undefined && args.bracketSize === undefined
      ? undefined
      : await countBracketEntrants(deps.supabase.service, found.tournamentId, kind);
  if (entrantsIn !== undefined) {
    const entrantsRefused = bracketEntrantsRefusal(kind, asked, entrantsIn);
    if (entrantsRefused) return entrantsRefused;
  }
  const shape = bracketShapeRefusal(args.qualifyCount ?? entrantsIn, asked);
  if (shape) return shape;
  const action = {
    kind: 'generate_bracket',
    tournamentId: found.tournamentId,
    ...(args.phaseType === undefined ? {} : { phaseType: args.phaseType }),
    ...(args.qualifyCount === undefined ? {} : { qualifyCount: args.qualifyCount }),
    ...(args.bracketSize === undefined ? {} : { bracketSize: args.bracketSize }),
  };
  return saveDraft(gate, [action], caller, deps);
}

export function registerDraftBracket(
  server: McpServer,
  caller: McpCaller,
  deps: McpToolDeps,
): void {
  server.registerTool(
    'draft_bracket',
    {
      description:
        "Draft a Tournament's bracket: the Event slug (`event`), the Tournament slug " +
        '(`tournament`), `phaseType` single_elim or double_elim (default: the ending of the ' +
        'Tournament format), `qualifyCount` ' +
        '(the top fighters who go through, 2 or more; default every registered fighter) and ' +
        '`bracketSize` (a power of 2, up to 128). A team Tournament takes single_elim only. ' +
        'Refuses a Tournament that already has a bracket. ' +
        'Refuses a `qualifyCount` above the fighters or teams still in, and a `bracketSize` ' +
        'above twice the field, where two byes would meet in the first round.' +
        TEAM_RULES_NEXT +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        tournament: slug,
        phaseType: generateBracketSchema.shape.phaseType,
        qualifyCount: generateBracketSchema.shape.qualifyCount,
        bracketSize: generateBracketSchema.shape.bracketSize,
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_bracket', () => draftBracket(input, caller, deps)),
  );
}
