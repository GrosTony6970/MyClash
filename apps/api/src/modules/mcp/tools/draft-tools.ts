/**
 * draft-tools.ts — Claude's draft tools (MCP slice 4b): each saves ONE assistant draft that the
 * person applies or rejects in the chat (ruling 1045). Every one goes through `draftGate`,
 * refuses what Apply would refuse (call X), and answers through `saveDraft`. `force` is never
 * exposed: a draft never replaces Pools or a bracket. `draft_match_schedule` is
 * `draft-match-schedule.ts`'s.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { createTournamentSchema, rulesetCodeSchema } from '../../events/dto/events.dto';
import { storedKind, type EntrantKind } from '../../events/tournament-kind';
import { catalogWeaponName } from '../../fighters/weapon-catalog.util';
import { generateBracketSchema, generatePoolsSchema } from '../../phases/dto/phases.dto';
import { buildBracketShape, refuseBracketAboveEntrants } from '../../phases/bracket-shape';
import { countBracketEntrants } from '../../phases/entrant-reads';
import { existingPhase } from '../../phases/existing-phase';
import { poolPhasesOf, formatOfTournament } from '../../phases/pool-phases';
import { isFormatDamaged } from '../../phases/format-damaged';
import type { TournamentFormat } from '@myclash/types/tournament-format';
import { assertTeamBracketType } from '../../phases/team-bracket-ranking';
import { teamDrawOf, type TeamSpread } from '../../phases/team-pool-draw';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import {
  DRAFT_ANNOTATIONS,
  DRAFT_NEXT,
  draftGate,
  saveDraft,
  TEAM_RULES_NEXT,
  type DraftAnswer,
  type DraftGate,
} from './draft-gate';
import { registerDraftMatchSchedule } from './draft-match-schedule';
import { answer, isRefusal, slug, type McpRefusal } from './mcp-answer';
import { readableTournamentIn, tournamentIdBySlug } from './readable-event';
import { FORMAT_CARD_IDS, type FormatCardId } from '@myclash/types/tournament-format';

/** A Tournament's code-level ruleset when Claude names none: the one `create_tournament` uses. */
const DEFAULT_RULESET = 'TF_v1';

export interface DraftTournamentArgs {
  event: string;
  name: string;
  slug: string;
  weapon?: string;
  ruleset?: string;
  /** A format card by its id (S3); none: "Pools, then single elimination". Never Custom. */
  format?: FormatCardId;
}

/** A ruleset the Event's organisation cannot use refuses, as Create Tournament would. */
async function rulesetRefusal(
  deps: McpToolDeps,
  code: string,
  gate: DraftGate,
  caller: McpCaller,
): Promise<McpRefusal | null> {
  const org = { organization_id: gate.orgId };
  try {
    await deps.events.usableRulesetVersion(code, undefined, org, caller.userId);
    return null;
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    return { refusal: `MyClash has no ruleset "${code}" that ${gate.event.name} can use.` };
  }
}

/** `draft_tournament`: a new Tournament, by name and slug (call Y). */
export async function draftTournament(
  args: DraftTournamentArgs,
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<DraftAnswer | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const { event } = gate;
  if (await tournamentIdBySlug(deps, event.id, args.slug)) {
    return { refusal: `${event.name} already has a Tournament "${args.slug}".` };
  }
  const weapon =
    args.weapon === undefined
      ? undefined
      : await catalogWeaponName(deps.supabase.service, args.weapon);
  if (weapon === null) {
    return { refusal: `MyClash has no weapon "${args.weapon}" in its catalogue.` };
  }
  const rulesetCode = args.ruleset ?? DEFAULT_RULESET;
  const ruleset = await rulesetRefusal(deps, rulesetCode, gate, caller);
  if (ruleset) return ruleset;
  const action = {
    kind: 'create_tournament',
    name: args.name,
    slug: args.slug,
    ...(weapon === undefined ? {} : { weapon }),
    rulesetCode,
    ...(args.format === undefined ? {} : { format: args.format }),
  };
  return saveDraft(gate, [action], caller, deps);
}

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

/** The Tournament's kind, as Apply reads it (`storedKind` throws when it was not read). */
async function tournamentKind(deps: McpToolDeps, tournamentId: string): Promise<EntrantKind> {
  const { data, error } = await deps.supabase.service
    .from('tournaments')
    .select('entrant_kind')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw new Error(`tournament kind read failed: ${error.message}`);
  return storedKind((data as { entrant_kind?: unknown } | null)?.entrant_kind);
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
  const action = {
    kind: 'generate_pools',
    tournamentId: found.tournamentId,
    ...(args.poolCount === undefined ? {} : { poolCount: args.poolCount }),
    ...(args.targetSize === undefined ? {} : { targetSize: args.targetSize }),
    ...(args.schoolSeparation === undefined
      ? {}
      : { enforceSchoolSeparation: args.schoolSeparation }),
    ...(args.skillBalance === undefined ? {} : { enforceSkillBalance: args.skillBalance }),
    ...(args.teamSpread === undefined ? {} : { teamSpread: args.teamSpread }),
  };
  const saved = await saveDraft(gate, [action], caller, deps);
  // Generate Pools makes round 1 (S2 part 2): the later rounds are the organiser's to draw.
  // A damaged format (ruling 84) only costs the note: the draft is saved already.
  const format = await formatOfTournament(deps.supabase.service, found.tournamentId).catch(
    (error: unknown) => {
      if (isFormatDamaged(error)) return null;
      throw error;
    },
  );
  if (isRefusal(saved) || !format || format.poolRounds === 1) return saved;
  return {
    ...saved,
    note: `This draft makes pool round 1. The format has later pool rounds: the organiser prepares and draws them on the Pools page; no tool does.${levelsNote(format)}`,
  };
}

/** " Rounds 2 and 3 have Upper and Lower Pools.": the later rounds with levels (S2 part 3). */
function levelsNote(format: TournamentFormat): string {
  const rounds = format.cuts.flatMap((cut, index) => (cut.tiers ? [index + 2] : []));
  if (rounds.length === 0) return '';
  if (rounds.length === 1) return ` Round ${rounds[0]} has Upper and Lower Pools.`;
  return ` Rounds ${rounds.join(' and ')} have Upper and Lower Pools.`;
}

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
 * check Apply runs): double elimination. Generate Bracket's default type is single elimination.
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
  const kind = await tournamentKind(deps, found.tournamentId);
  const kindRefused = bracketKindRefusal(kind, args);
  if (kindRefused) return kindRefused;
  // The entrants still in, read only when Claude names a count or a size.
  const entrantsIn =
    args.qualifyCount === undefined && args.bracketSize === undefined
      ? undefined
      : await countBracketEntrants(deps.supabase.service, found.tournamentId, kind);
  if (entrantsIn !== undefined) {
    const entrantsRefused = bracketEntrantsRefusal(kind, args, entrantsIn);
    if (entrantsRefused) return entrantsRefused;
  }
  const shape = bracketShapeRefusal(args.qualifyCount ?? entrantsIn, args);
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
  // Exactly one: given both, Generate Pools uses poolCount and ignores the size the draft shows.
  .refine((a) => (a.poolCount === undefined) !== (a.targetSize === undefined), {
    message: 'Give poolCount or targetSize, not both.',
  });

/**
 * Create Tournament's own name rule (2 to 200 characters), on the trimmed name: a name of spaces
 * would pass it and save a draft the shape check fails.
 */
const tournamentName = z.string().trim().pipe(createTournamentSchema.shape.name);

export function registerDraftTools(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
  server.registerTool(
    'draft_tournament',
    {
      description:
        'Draft a new Tournament at an Event (`event`, its slug): its `name`, a `slug` (lowercase ' +
        'letters, digits and hyphens, new in the Event), a `weapon` by its MyClash catalogue name ' +
        'and a `ruleset` by its code (default TF_v1). Its `format` is one of the format cards: ' +
        `${FORMAT_CARD_IDS.join(', ')} (default pools-single: Pools, then single elimination); ` +
        "a format of its own is built on the Tournament's Format tab, by the organiser." +
        DRAFT_NEXT,
      inputSchema: {
        event: slug,
        name: tournamentName,
        slug: createTournamentSchema.shape.slug,
        weapon: z.string().min(1).max(200).optional(),
        ruleset: rulesetCodeSchema.min(1).optional(),
        format: z.enum(FORMAT_CARD_IDS as [FormatCardId, ...FormatCardId[]]).optional(),
      },
      annotations: DRAFT_ANNOTATIONS,
    },
    (input) => answer('draft_tournament', () => draftTournament(input, caller, deps)),
  );
  server.registerTool(
    'draft_pools',
    {
      description:
        "Draft a Tournament's Pools: the Event slug (`event`), the Tournament slug " +
        '(`tournament`), and one of `poolCount` or `targetSize` (fighters per Pool, 3 to 12); ' +
        '`schoolSeparation` keeps clubs apart, `skillBalance` spreads the ratings. A team ' +
        'Tournament instead needs `teamSpread`: seed, rating (the average rating of its named ' +
        'seat-holders) or random, and takes neither of those two. ' +
        'Refuses a Tournament that already has Pools. It makes pool round 1: a Tournament of ' +
        'two or three pool rounds prepares and draws the later ones on its Pools page, and no ' +
        'tool does; the answer says so in `note`.' +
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

function registerDraftBracket(server: McpServer, caller: McpCaller, deps: McpToolDeps): void {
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
