/**
 * draft-bracket.ts — `draft_bracket`, Claude's draft of a Tournament's bracket (MCP slice 4b): moved
 * out of `draft-tools.ts`, whose header says what every draft tool does.
 *
 * With no `phaseType` the draft stores none, and Apply's Generate takes the format's ending then;
 * the note says the type judged now. The race: the format's ending changes between the draft and
 * the yes, so the yes builds the other type, and a refusal of that type comes after the claim.
 */
import { BadRequestException, ConflictException } from '@nestjs/common';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { bracketTypeOf, type TournamentFormat } from '@myclash/types/tournament-format';
import type { EntrantKind } from '../../events/tournament-kind';
import { generateBracketSchema } from '../../phases/dto/phases.dto';
import { buildBracketShape, refuseBracketAboveEntrants } from '../../phases/bracket-shape';
import { bracketTakesUpperOnly, countBracketEntrants } from '../../phases/entrant-reads';
import { existingPhase } from '../../phases/existing-phase';
import { phaseOfRound, poolPhasesOf } from '../../phases/pool-phases';
import { databaseFailed } from '../../../common/database-failed';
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
import { formatFor, tournamentKind } from './draft-tournament-reads';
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
 * else the entrants still in (Auto with a size of 4 and six in is refused here, as at Apply).
 */
function bracketShapeRefusal(fighterCount: number, args: DraftBracketArgs): McpRefusal | null {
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
 * fewer than 2 to seat, a qualify count above the entrants still in, or a size where two byes
 * would meet. The count is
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
  const phaseType = (format: TournamentFormat) => args.phaseType ?? bracketTypeOf(format);
  const kind = await tournamentKind(deps, found.tournamentId);
  // The kind first, then the format, as Generate asks them.
  const kindRefused = bracketKindRefusal(kind, args);
  if (kindRefused) return kindRefused;
  const format = await formatFor(deps, found.tournamentId, phaseType);
  if (isRefusal(format)) return format;
  const asked = { ...args, phaseType: phaseType(format) };
  const sized = await sizedBracket(deps, { tournamentId: found.tournamentId, kind, format }, asked);
  if (isRefusal(sized)) return sized;
  const { qualifyCount, bracketSize } = sized.size;
  const action = {
    kind: 'generate_bracket',
    tournamentId: found.tournamentId,
    ...(args.phaseType === undefined ? {} : { phaseType: args.phaseType }),
    ...(qualifyCount === undefined ? {} : { qualifyCount }),
    ...(bracketSize === undefined ? {} : { bracketSize }),
  };
  // Every read is before the save: a read that fails after it would answer a failure for a draft
  // that is saved and ready.
  const fill = await fillNote(deps, found.tournamentId, format);
  const judged = args.phaseType === undefined ? judgedType(asked.phaseType) : undefined;
  const saved = await saveDraft(gate, [action], caller, deps);
  if (isRefusal(saved)) return saved;
  return { ...saved, note: [judged, sized.note, fill].filter(Boolean).join(' ') };
}

/** The type a draft with no `phaseType` was judged as: the format's ending now (not stored). */
const judgedType = (phaseType: 'single_elim' | 'double_elim') =>
  `With no type given, the bracket is ${phaseType === 'double_elim' ? 'double' : 'single'} ` +
  "elimination: the ending of the Tournament's format.";

const PRESS = 'somebody presses "Auto-populate bracket" on the Bracket page of MyClash';

/**
 * What fills the bracket, and when, for this Tournament now. Generate makes it empty. The end of a
 * bout of the last pool round, or of a Swiss bout, fills it (`maybePopulateBracket`, by
 * `populateBracket`) once every bout it seeds from has ended. One made after that bout stays empty
 * until the button; so does one with no Pools nor Swiss phase, filled from the Registrations.
 */
async function fillNote(
  deps: McpToolDeps,
  tournamentId: string,
  format: TournamentFormat,
): Promise<string> {
  const empty = 'Once applied, the bracket is empty.';
  if (format.start === 'none') {
    return `${empty} With no Pools, it is filled from the Registrations when ${PRESS}.`;
  }
  if (format.start !== 'pools') {
    return (
      `${empty} MyClash fills it by itself when the last Swiss bout ends; if the Swiss phase ` +
      `is over already, it stays empty until ${PRESS}.`
    );
  }
  const last = format.poolRounds === 1 ? 'Pool bout' : `bout of pool round ${format.poolRounds}`;
  if (await boutsLeft(deps, tournamentId, format.poolRounds)) {
    // Places only: the bracket waits for the Upper Pools alone, and any bout of the round ending
    // after them fills it, a Lower one too (`lastRoundGate`). No noun: Fighters or teams (1427).
    if (bracketTakesUpperOnly(format)) {
      return (
        `${empty} It seeds from the Upper Pools alone: MyClash fills it by itself at the end of a ` +
        `${last}, once every one of their bouts has ended.`
      );
    }
    return `${empty} MyClash fills it by itself at the end of the last ${last}.`;
  }
  return `${empty} The last ${last} has ended already, so it stays empty until ${PRESS}.`;
}

/** Whether the last pool round has a bout to end: it is not made yet, or a bout is not over. */
async function boutsLeft(deps: McpToolDeps, tournamentId: string, round: 1 | 2 | 3) {
  const db = deps.supabase.service;
  const phase = phaseOfRound(await poolPhasesOf(db, tournamentId), round);
  if (!phase) return true;
  const { count, error } = await db
    .from('matches')
    .select('id', { count: 'exact', head: true })
    .eq('phase_id', phase.id)
    .not('status', 'in', '(completed,voided)');
  if (error) throw databaseFailed('the read of matches', error);
  return (count ?? 0) > 0;
}

/** The count and the size a draft sends: what Claude gave, else the format's (`formatSize`). */
type BracketSize = Pick<DraftBracketArgs, 'qualifyCount' | 'bracketSize'>;

/**
 * The count and the size of the bracket, checked as Generate checks them, or the refusal. The
 * entrants still in are always read: with neither a count nor a size, fewer than 2 still refuses.
 */
async function sizedBracket(
  deps: McpToolDeps,
  of: { tournamentId: string; kind: EntrantKind; format: TournamentFormat },
  asked: DraftBracketArgs & { phaseType: 'single_elim' | 'double_elim' },
): Promise<{ size: BracketSize; note?: string } | McpRefusal> {
  const entrantsIn = await countBracketEntrants(deps.supabase.service, of.tournamentId, of.kind);
  const given = asked.qualifyCount !== undefined || asked.bracketSize !== undefined;
  const sized: { size: BracketSize; note?: string } = given
    ? { size: { qualifyCount: asked.qualifyCount, bracketSize: asked.bracketSize } }
    : of.format.bracketSize === null
      ? { size: {} }
      : formatSize(of.format.bracketSize, asked.phaseType, entrantsIn);
  const judged = { ...asked, ...sized.size };
  const refused =
    bracketEntrantsRefusal(of.kind, judged, entrantsIn) ??
    bracketShapeRefusal(judged.qualifyCount ?? entrantsIn, judged);
  return refused ?? sized;
}

/**
 * The format's bracket size, when Claude gives neither a count nor a size (ruling 1062.11, M5).
 * Single elimination: more still in than the size, that many qualify ("top 16" = the best 16);
 * fewer, the size with byes, when two byes never meet (at most twice the field). Double
 * elimination: the size, when Generate builds it for this field (its play-ins keep their meaning).
 * A size that does not fit is left out, and the note says why: the bracket is made for them all.
 */
function formatSize(
  size: number,
  phaseType: 'single_elim' | 'double_elim',
  entrantsIn: number,
): { size: BracketSize; note?: string } {
  const leftOut = (why: string) => ({
    size: {},
    note:
      `The format's bracket size of ${size} is left out: ${why}. The bracket is made for the ` +
      `${entrantsIn} still in.`,
  });
  if (phaseType === 'single_elim') {
    if (entrantsIn > size) return { size: { qualifyCount: size } };
    if (size <= 2 * entrantsIn) return { size: { bracketSize: size } };
    return leftOut(`with ${entrantsIn} still in, two byes would meet in its first round`);
  }
  try {
    buildBracketShape(entrantsIn, { phaseType, bracketSize: size });
    return { size: { bracketSize: size } };
  } catch (refused) {
    if (!(refused instanceof BadRequestException)) throw refused;
    return leftOut(`MyClash cannot build it for them (${refused.message})`);
  }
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
        'Tournament format, which `note` then names), `qualifyCount` ' +
        '(the top fighters or teams who go through, 2 or more) and ' +
        '`bracketSize` (a power of 2, up to 128). With neither, the bracket size of the format, ' +
        'when it has one: single elimination, the best that many when more are still in, else a ' +
        'bracket of that size with byes; double elimination, that size when MyClash can build it ' +
        'for those still in. A size of the format that does not fit is left out, and `note` says ' +
        'why; then, as with no size in the format, every fighter or team still in goes through. ' +
        'Refuses a bracket the format has not. Its `note` also says what fills the bracket, which ' +
        'is made empty, and when: MyClash by itself once the bouts it seeds from have ended (with ' +
        'levels and places only, those of the Upper Pools), or the "Auto-populate bracket" button ' +
        'on the Bracket page when they have ended already or the Tournament has no Pools. ' +
        'A team Tournament takes single_elim only. ' +
        'Refuses a Tournament that already has a bracket. ' +
        'Refuses fewer than 2 fighters or teams still in, and a `qualifyCount` above them. ' +
        'Refuses a `bracketSize` in single elimination above twice the field, where two byes ' +
        'would meet in the first round, and in double elimination above the field or below half ' +
        'of it.' +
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
