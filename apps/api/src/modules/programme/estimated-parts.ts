import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';
import { blockOfRow } from './block-row';
import type { ProgrammeBlock } from '@myclash/types';

interface PhaseRow {
  tournament_id: string;
  type: string;
  round: number | null;
  drawn_at: string | null;
}

/** A part's key: its Tournament, its kind as a block names it, its pool round (1 otherwise). */
const keyOf = (tournamentId: string, phase: string, round: number) =>
  `${tournamentId}:${phase}:${round}`;

/** The block kinds a phase draws: a Pool phase its round's Pools, a bracket its Bracket and Finals. */
function partsOfPhase(phase: PhaseRow): string[] {
  const t = phase.tournament_id;
  if (phase.type === 'pool') {
    const round = phase.round ?? 1;
    // Drawn (correction 5): round 1 always has its Fighters; a later round once it is drawn. A
    // prepared round has bouts with no names, and is still estimated.
    return round === 1 || phase.drawn_at !== null ? [keyOf(t, 'pool', round)] : [];
  }
  if (phase.type === 'swiss') return [keyOf(t, 'swiss', 1)];
  // A bracket prepared in advance has its real bouts and size (decision 36): drawn.
  return [keyOf(t, 'bracket', 1), keyOf(t, 'finals', 1)];
}

/**
 * The parts of the Event's Tournaments that are drawn, for the "Estimated" mark (ruling 75). ONE
 * read of every phase of the Event (`phases` has no `event_id`: through its Tournament); no bout is
 * counted.
 */
export async function drawnParts(db: SupabaseClient, eventId: string): Promise<Set<string>> {
  const { data, error } = await db
    .from('phases')
    .select('id, tournament_id, type, round, drawn_at, tournaments!inner(event_id)')
    .eq('tournaments.event_id', eventId);
  if (error) throw databaseFailed('the read of phases', error);
  return new Set(((data ?? []) as PhaseRow[]).flatMap(partsOfPhase));
}

/**
 * Whether a block reads as estimated: a competition block of a Tournament whose part is not drawn.
 * An admin, break or workshop block never is; nor a block whose Tournament was deleted.
 */
export function isEstimated(
  block: Pick<
    ProgrammeBlock,
    'blockType' | 'competitionId' | 'competitionPhase' | 'competitionRound'
  >,
  drawn: ReadonlySet<string>,
): boolean {
  if (block.blockType !== 'competition' || !block.competitionId || !block.competitionPhase) {
    return false;
  }
  const round = block.competitionPhase === 'pool' ? block.competitionRound : 1;
  return !drawn.has(keyOf(block.competitionId, block.competitionPhase, round));
}

/** A reader of block rows for one Event: the drawn parts read once, each row mapped with them. */
export async function blockReader(
  db: SupabaseClient,
  eventId: string,
): Promise<(raw: Record<string, unknown>) => ProgrammeBlock> {
  const drawn = await drawnParts(db, eventId);
  return (raw) => {
    const block = blockOfRow(raw, false);
    return { ...block, estimated: isEstimated(block, drawn) };
  };
}
