/**
 * draft-tournament-reads.ts — what Claude's Pools and bracket drafts read of their Tournament before
 * they save (`draft-tools.ts`, `draft-bracket.ts`).
 */
import type { PhaseType, TournamentFormat } from '@myclash/types/tournament-format';
import { storedKind, type EntrantKind } from '../../events/tournament-kind';
import { isFormatDamaged } from '../../phases/format-damaged';
import { phaseNotInFormat } from '../../phases/format-gate';
import { formatOfTournament } from '../../phases/pool-phases';
import type { McpToolDeps } from '../mcp-server';
import type { McpRefusal } from './mcp-answer';

/** The Tournament's kind, as Apply reads it (`storedKind` throws when it was not read). */
export async function tournamentKind(
  deps: McpToolDeps,
  tournamentId: string,
): Promise<EntrantKind> {
  const { data, error } = await deps.supabase.service
    .from('tournaments')
    .select('entrant_kind')
    .eq('id', tournamentId)
    .maybeSingle();
  if (error) throw new Error(`tournament kind read failed: ${error.message}`);
  return storedKind((data as { entrant_kind?: unknown } | null)?.entrant_kind);
}

/**
 * The Tournament's format, and the refusal of a draft whose phase it has not; both in their owners'
 * words, which name no id: a format MyClash cannot read (`format_damaged`, ruling 84: repaired on its
 * Format tab) and a phase outside the format (`phaseNotInFormat`). Generate refuses both, and after the
 * claim the draft would fail as "part of it may have run".
 */
export async function formatFor(
  deps: McpToolDeps,
  tournamentId: string,
  type: (format: TournamentFormat) => PhaseType,
): Promise<TournamentFormat | McpRefusal> {
  let format: TournamentFormat;
  try {
    format = await formatOfTournament(deps.supabase.service, tournamentId);
  } catch (error) {
    if (!isFormatDamaged(error)) throw error;
    return { refusal: (error as Error).message };
  }
  const notInFormat = phaseNotInFormat(format, type(format));
  return notInFormat ? { refusal: notInFormat.message } : format;
}
