import type { SupabaseClient } from '@supabase/supabase-js';
import type { TournamentWarning } from '@myclash/types';
import { formatOrDamaged } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import type { EntrantKind } from '../events/tournament-kind';
import { poolRoundCountOf } from './block-row';
import { estimateFormatBouts, headCount, type FormatBouts } from './format-estimate';
import { poolRoundCounts, type PoolRoundCount } from './pool-round-counts';

/** A Tournament as Suggest reads it (S4: its cap, kind, status and format size the estimate). */
export interface SuggestTournament {
  id: string;
  name: string;
  status: string;
  max_participants: number | null;
  entrant_kind: EntrantKind;
  format_json: unknown;
}

/** A Tournament's parts, as Suggest sizes their blocks. */
export interface TournamentStats {
  id: string;
  name: string;
  /** Each pool round with bouts, or estimated; `drawn` per correction 5 (round 1, or `drawn_at`). */
  poolRounds: Array<PoolRoundCount & { drawn: boolean }>;
  /** The format's pool rounds, as a read block counts them (`poolRoundCountOf`): names round 1. */
  poolRoundCount: number;
  /**
   * Bouts the WHOLE Swiss phase will produce — `roundCount × ⌊entrants/2⌋` — not the bouts that
   * happen to exist yet. Rounds are paired one at a time as the previous one completes, so sizing
   * the block off existing matches would reserve room for round 1 alone.
   */
  swissMatchCount: number;
  /** A Swiss phase exists: it is drawn. */
  swissDrawn: boolean;
  bracketMatchCount: number;
  /** Final-round bracket matches (gold + bronze) — carved into a Finals block. */
  finalsMatchCount: number;
  /** A bracket phase exists (a bracket prepared in advance has its real bouts, decision 36). */
  bracketDrawn: boolean;
}

/** What Suggest reads of the parts that have bouts: its own readers, handed in. */
export interface PartReaders {
  db: SupabaseClient;
  bracketCounts: (tournamentId: string) => Promise<{ bracket: number; finals: number }>;
  swissCount: (swissPhases: Array<{ id: string; config_json?: unknown }>) => Promise<number>;
}

interface PhaseRow {
  id: string;
  type: string;
  round: number | null;
  config_json?: unknown;
  drawn_at: string | null;
}

const isElimination = (phase: PhaseRow) =>
  phase.type === 'single_elim' || phase.type === 'double_elim';
const roundOf = (phase: PhaseRow) => phase.round ?? 1;

/**
 * Each Tournament's parts (ruling 74): a part with bouts as today, a part without from the
 * estimate of its format (`estimateFormatBouts`), sized on `headCount`. A completed Tournament gets
 * no estimate (nothing of it is still to fight). A damaged format, or fewer than two to count with
 * nothing drawn, gets no estimate and a warning naming the Tournament: one broken Tournament never
 * fails the Suggest of the others.
 */
export async function suggestStatsOf(
  readers: PartReaders,
  tournaments: readonly SuggestTournament[],
  entrants: ReadonlyMap<string, number>,
): Promise<{ stats: TournamentStats[]; warnings: TournamentWarning[] }> {
  const stats: TournamentStats[] = [];
  const warnings: TournamentWarning[] = [];
  for (const t of tournaments) {
    const counted = await partsWithBouts(readers, t);
    const anyDrawn =
      counted.bracketDrawn || counted.swissDrawn || counted.poolRounds.some((r) => r.drawn);
    const warn = (code: TournamentWarning['code']) =>
      warnings.push({ code, tournamentId: t.id, tournamentName: t.name });
    if (t.status === 'completed') {
      stats.push(counted);
      continue;
    }
    const format = formatOrDamaged(t.format_json);
    const n = headCount({ cap: t.max_participants, entrants: entrants.get(t.id) ?? 0, anyDrawn });
    if (format === 'damaged') warn('format_damaged');
    else if (!anyDrawn && n < 2) warn('too_few_entrants');
    stats.push(
      format === 'damaged' || (!anyDrawn && n < 2)
        ? counted
        : withEstimate(counted, estimateFormatBouts(format, n)),
    );
  }
  return { stats, warnings };
}

const isDrawnRound = (phase: PhaseRow) => roundOf(phase) === 1 || phase.drawn_at !== null;

/** Today's counts: the parts that have bouts, read as before S4. */
async function partsWithBouts(readers: PartReaders, t: SuggestTournament) {
  const { data, error } = await readers.db
    .from('phases')
    // config_json carries the Swiss roundCount; round, the pool round; drawn_at, whether it is drawn.
    .select('id, type, round, config_json, drawn_at')
    .eq('tournament_id', t.id);
  if (error) throw databaseFailed('the read of phases', error);
  const phases = (data ?? []) as PhaseRow[];
  const pools = phases.filter((p) => p.type === 'pool');
  const drawn = (round: number) => pools.some((p) => roundOf(p) === round && isDrawnRound(p));
  const rounds = await poolRoundCounts(readers.db, pools);
  const { bracket, finals } = await readers.bracketCounts(t.id);
  const swissPhases = phases.filter((p) => p.type === 'swiss');
  const counted: TournamentStats = {
    id: t.id,
    name: t.name,
    poolRounds: rounds.map((r) => ({ ...r, drawn: drawn(r.round) })),
    poolRoundCount: poolRoundCountOf(t.format_json),
    swissMatchCount: await readers.swissCount(swissPhases),
    swissDrawn: swissPhases.length > 0,
    bracketMatchCount: bracket,
    finalsMatchCount: finals,
    bracketDrawn: phases.some(isElimination),
  };
  return counted;
}

/** Each part without bouts takes the estimate's; a part with bouts keeps its own count. */
function withEstimate(counted: TournamentStats, estimate: FormatBouts): TournamentStats {
  const has = (round: number) => counted.poolRounds.some((r) => r.round === round);
  const poolRounds = [
    ...counted.poolRounds,
    ...estimate.poolRounds.filter((r) => !has(r.round)).map((r) => ({ ...r, drawn: false })),
  ].sort((a, b) => a.round - b.round);
  const bracketKept = counted.bracketMatchCount > 0;
  return {
    ...counted,
    poolRounds,
    swissMatchCount: counted.swissDrawn ? counted.swissMatchCount : estimate.swiss,
    bracketMatchCount: bracketKept ? counted.bracketMatchCount : estimate.bracket,
    finalsMatchCount: bracketKept ? counted.finalsMatchCount : estimate.finals,
  };
}
