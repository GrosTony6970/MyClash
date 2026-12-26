import type { SupabaseClient } from '@supabase/supabase-js';
import { Logger } from '@nestjs/common';
import { hhmmToMinutes } from '@myclash/time';
import { databaseFailed } from '../../common/database-failed';
import { finalRoundOf, sheetLengthFor, sheetRestFor } from '../schedule/planned-length';
import { computeNeededMin, swissBoutCount } from './needed-minutes';
import { readPartLices } from './part-lices';
import { poolBottleneckMinutes } from './pool-bottleneck';
import { poolRoundCounts } from './pool-round-counts';
import { readProgrammeSheet } from './programme-sheet';

/** The part a draw just made: its phase, and what sizes it. */
export type DrawnPart =
  | { kind: 'pool'; phaseId: string; round: number }
  | { kind: 'bracket'; phaseId: string }
  | { kind: 'swiss'; entrants: number; roundCount: number };

/** What a draw answers beside its bouts (ruling 76): the minutes over its block, or nothing. */
export type OverBlock = { minutes: number } | null;

interface BlockRow {
  event_id: string;
  start_time: string;
  end_time: string;
  competition_round: number | null;
  lice_count: number;
}

const PHASES_OF: Record<DrawnPart['kind'], string[]> = {
  pool: ['pool'],
  // Suggest carves the bracket's final round into a Finals block: the bracket is measured
  // against both together.
  bracket: ['bracket', 'finals'],
  swiss: ['swiss'],
};

const logger = new Logger('OverBlock');

/**
 * The warning at the draw (S4, ruling 76): how many minutes more the part's bouts need than the
 * programme block(s) of that part, measured the way Suggest sizes a block (the same helpers, the
 * same sheet). Null when they fit, or when the part has no block (no programme yet: the ordinary
 * case). A plain function over the database client, so the phases and Swiss modules need no edge
 * to the programme module.
 *
 * Never refuses and never fails the draw: the bouts are written already. A read that fails is
 * logged and answers null.
 */
export async function overBlockMinutes(
  db: SupabaseClient,
  tournamentId: string,
  part: DrawnPart,
): Promise<OverBlock> {
  try {
    return await measure(db, tournamentId, part);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    logger.warn(`The warning at the draw of ${tournamentId} was not measured: ${why}`);
    return null;
  }
}

async function measure(db: SupabaseClient, tournamentId: string, part: DrawnPart) {
  const blocks = await blocksOfPart(db, tournamentId, part);
  const [first] = blocks;
  if (!first) return null;
  const eventId = first.event_id;
  const [sheet, pistes] = await Promise.all([
    readProgrammeSheet(db, eventId),
    readPartLices(db, eventId, [tournamentId]),
  ]);
  // The part's pistes, no more of them than its block has: those Generate lays its bouts on.
  const lices = Math.min(
    pistes.sizedOn(tournamentId, part.kind, part.kind === 'pool' ? part.round : 1),
    Math.max(1, ...blocks.map((b) => b.lice_count)),
  );
  const len = (kind: Parameters<typeof sheetLengthFor>[0]) =>
    sheetLengthFor(kind, sheet, tournamentId);
  const needed = await neededMinutes(db, part, lices, len, {
    gapSec: sheet.matchGapSeconds,
    // A Pool takes its Tournament's mid-Pool rest, as Generate lays it.
    restMin: sheetRestFor(sheet, tournamentId),
  });
  const allocated = blocks.reduce(
    (sum, b) => sum + hhmmToMinutes(b.end_time) - hhmmToMinutes(b.start_time),
    0,
  );
  const over = Math.ceil(needed - allocated);
  return over > 0 ? { minutes: over } : null;
}

async function blocksOfPart(
  db: SupabaseClient,
  tournamentId: string,
  part: DrawnPart,
): Promise<BlockRow[]> {
  const { data, error } = await db
    .from('event_programme_blocks')
    .select('event_id, start_time, end_time, competition_round, lice_count')
    .eq('competition_id', tournamentId)
    .in('competition_phase', PHASES_OF[part.kind]);
  if (error) throw databaseFailed('the read of event_programme_blocks', error);
  const rows = (data ?? []) as BlockRow[];
  return part.kind === 'pool'
    ? rows.filter((b) => (b.competition_round ?? 1) === part.round)
    : rows;
}

async function neededMinutes(
  db: SupabaseClient,
  part: DrawnPart,
  lices: number,
  len: (kind: 'pool' | 'swiss' | 'elimination' | 'finals') => number,
  { gapSec, restMin }: { gapSec: number; restMin: number },
): Promise<number> {
  if (part.kind === 'swiss') {
    return computeNeededMin(
      swissBoutCount(part.entrants, part.roundCount),
      lices,
      len('swiss'),
      gapSec,
    );
  }
  if (part.kind === 'pool') {
    const [counts] = await poolRoundCounts(db, [{ id: part.phaseId, round: part.round }]);
    return poolBottleneckMinutes(counts?.perPoolCounts ?? [], lices, len('pool'), gapSec, restMin);
  }
  const rounds = await bracketRounds(db, part.phaseId);
  const final = finalRoundOf(rounds);
  const finals = rounds.filter((round) => round !== null && round === final).length;
  return (
    computeNeededMin(rounds.length - finals, lices, len('elimination'), gapSec) +
    computeNeededMin(finals, lices, len('finals'), gapSec)
  );
}

/** Each bout of the bracket, by its slot's round (its final round is the Finals). */
async function bracketRounds(db: SupabaseClient, phaseId: string): Promise<Array<number | null>> {
  const { data, error } = await db
    .from('matches')
    .select('id, bracket_slots(round)')
    .eq('phase_id', phaseId);
  if (error) throw databaseFailed('the read of matches', error);
  // A many-to-one embed is an object; read either shape (the embed flip).
  return ((data ?? []) as unknown as Array<{ bracket_slots: unknown }>).map((row) => {
    const slot = Array.isArray(row.bracket_slots) ? row.bracket_slots[0] : row.bracket_slots;
    return (slot as { round?: number | null } | null)?.round ?? null;
  });
}
