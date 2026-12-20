/**
 * pool-round-gate.ts — what Claude's two drafts of a later pool round take and ask first, and how they
 * word an owner's refusal (slice S7; rulings 1049, 1050, 1062).
 */
import { z } from 'zod';
import { isOver } from '../../../common/live-status';
import {
  ownerRefusal,
  readRoundTournament,
  type RoundTournament,
} from '../../organizer-ai-assistant/pool-round-action';
import { prepareRoundSchema } from '../../phases/pool-rounds/pool-rounds.dto';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import { draftGate, type DraftGate } from './draft-gate';
import { isRefusal, slug, type McpRefusal } from './mcp-answer';
import { noTournamentRefusal, readableTournamentIn } from './readable-event';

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

/**
 * The draft gate, then the Tournament by its web address: one that is over refuses (ruling 1062.8). A
 * Tournament of either kind.
 */
export async function roundGate(
  args: { event: string; tournament: string },
  caller: McpCaller,
  deps: McpToolDeps,
): Promise<{ gate: DraftGate; tournament: RoundTournament } | McpRefusal> {
  const gate = await draftGate(args.event, caller, deps);
  if (isRefusal(gate)) return gate;
  const found = await readableTournamentIn(gate.event, args.tournament, caller, deps);
  if (isRefusal(found)) return found;
  const db = deps.supabase.service;
  const tournament = await readRoundTournament(db, gate.event.id, found.tournamentId);
  // Deleted between the two reads: the same refusal as a Tournament the Event never had.
  if (!tournament) return noTournamentRefusal(args.tournament, gate.event);
  if (isOver(tournament.status)) {
    return {
      refusal: 'This Tournament has ended or been archived: its pool rounds no longer change.',
    };
  }
  return { gate, tournament };
}

/** The owners' refusals that say what is wrong in words of their own, with no id. */
const OWN_WORDS: ReadonlySet<string> = new Set([
  'round_not_in_format',
  'round_before_missing',
  'format_damaged',
  'pool_size_below_two',
  'round_has_no_tiers',
  'round_not_over',
  'later_round_drawn',
]);

/**
 * What an owner's check refuses, for Claude: in the tool's `words` for its code, else in the owner's.
 * Any other throw is a failure, and stays one.
 */
export function roundRefusal(
  error: unknown,
  words: Readonly<Record<string, string>> = {},
): McpRefusal {
  const refusal = ownerRefusal(error);
  if (refusal && Object.hasOwn(words, refusal.code)) return { refusal: words[refusal.code]! };
  if (refusal && OWN_WORDS.has(refusal.code)) return { refusal: refusal.message };
  throw error;
}
