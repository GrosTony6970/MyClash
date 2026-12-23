import { Injectable, Logger } from '@nestjs/common';
import { formatOrDamaged, phaseOrderOf } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { parseSwissConfig } from '../swiss/dto/swiss-config.dto';
import { SupabaseService } from '../supabase/supabase.service';
import { bracketHasChampion, ELIMINATION_PHASES, type BracketPhase } from './bracket-over';
import { lastPartOf, type LastPart } from './last-part';

type Db = SupabaseService['service'];

interface PhaseRow {
  id: string;
  type: string;
  round: number | null;
  config_json: Record<string, unknown> | null;
}

export interface LastPartProgress {
  over: boolean;
  /** Null: the stored format is damaged (ruling 84), read as not over. */
  lastPart: LastPart | null;
  /** The phase to follow: the last part's own once it exists, else the latest phase there is. */
  livePhaseId: string | null;
}

/**
 * A press that is not made yet, for a caller that asks what it will end: the bouts it will leave
 * over, and the ended ones it will leave to fight. No bout is in both.
 */
export interface AsIfBouts {
  over: ReadonlySet<string>;
  toFight: ReadonlySet<string>;
}

const isElimination = (phase: PhaseRow) =>
  (ELIMINATION_PHASES as readonly string[]).includes(phase.type);

/**
 * "Is the last part of this Tournament's format over?" — one answer for the auto-finish and the
 * final ranking (ruling 78), so a Tournament ends and shows its places at the same moment.
 *
 * | last part (from the format)  | over when                                                     |
 * | ---------------------------- | ------------------------------------------------------------- |
 * | the bracket                  | it has a champion (`bracket-over.ts`)                         |
 * | the Swiss phase              | it exists and is finalised, or every configured round is done |
 * | pool round `poolRounds`      | its phase exists, has bouts, and no bout of the Tournament is |
 * |                              | left to fight                                                 |
 *
 * A part not made yet is not over. A bout of a Swiss phase finalised early, in a round after the
 * one it was finalised at, is set aside (ruling 80): it is no bout left, and fighting it changes
 * nothing. A damaged format is not over, logged with the Tournament: a bout save never fails on it,
 * and the Event's end still ends the Tournament.
 *
 * It runs inside every bout save: a few small reads, never the Swiss standings (they embed persons
 * and throw on a bad config).
 */
@Injectable()
export class FormatProgressService {
  private readonly logger = new Logger(FormatProgressService.name);

  constructor(private readonly supabase: SupabaseService) {}

  /** With `asIf`, the answer once the bouts are so; without it, as they are. */
  async lastPartOver(tournamentId: string, asIf?: AsIfBouts): Promise<LastPartProgress> {
    const format = formatOrDamaged(await this.storedFormat(tournamentId));
    if (format === 'damaged') {
      this.logger.warn(
        `Tournament ${tournamentId}: its stored format is no format; its last part reads as not over`,
      );
      return { over: false, lastPart: null, livePhaseId: null };
    }
    const lastPart = lastPartOf(format);
    const phases = await this.phasesOf(tournamentId);
    const own = phaseOfPart(phases, lastPart);
    const latest = [...phases].sort((a, b) => phaseOrderOf(b) - phaseOrderOf(a))[0];
    const livePhaseId = own[0]?.id ?? latest?.id ?? null;
    const left = async () => this.countLeft(tournamentId, await this.setAsideOf(phases), asIf);
    return { over: await this.partOver(tournamentId, lastPart, own, left), lastPart, livePhaseId };
  }

  /** Bouts of the Tournament neither completed nor voided, set-aside Swiss bouts left out. */
  async boutsLeft(tournamentId: string): Promise<number> {
    const phases = await this.phasesOf(tournamentId);
    return this.countLeft(tournamentId, await this.setAsideOf(phases));
  }

  private async partOver(
    tournamentId: string,
    lastPart: LastPart,
    own: PhaseRow[],
    left: () => Promise<number>,
  ): Promise<boolean> {
    if (lastPart.kind === 'bracket') {
      return bracketHasChampion(this.db(), tournamentId, own as BracketPhase[], left);
    }
    const [phase] = own;
    if (!phase) return false;
    if (lastPart.kind === 'swiss') return this.swissFinished(phase);
    return (await this.hasBouts(phase.id)) && (await left()) === 0;
  }

  /** Finalised early (decision 13), or every configured round complete. */
  private async swissFinished(phase: PhaseRow): Promise<boolean> {
    const config = parseSwissConfig(phase.config_json);
    if (!config) return false;
    if (config.finalized) return true;
    const { data, error } = await this.db()
      .from('swiss_rounds')
      .select('id, status')
      .eq('phase_id', phase.id);
    if (error) throw databaseFailed('the read of swiss_rounds', error);
    const done = ((data ?? []) as Array<{ status: string }>).filter(
      (round) => round.status === 'completed',
    ).length;
    return done >= config.roundCount;
  }

  /** The bouts of a Swiss phase finalised early, in the rounds after it (ruling 80). */
  private async setAsideOf(phases: PhaseRow[]): Promise<Set<string>> {
    const swiss = phases.find((phase) => phase.type === 'swiss');
    const finalized = swiss ? parseSwissConfig(swiss.config_json)?.finalized : null;
    if (!swiss || !finalized) return new Set();
    const { data, error } = await this.db()
      .from('matches')
      .select('id, swiss_rounds!inner(phase_id, round_number)')
      .eq('swiss_rounds.phase_id', swiss.id)
      .gt('swiss_rounds.round_number', finalized.atRound);
    if (error) throw databaseFailed('the read of matches', error);
    return new Set(((data ?? []) as Array<{ id: string }>).map((bout) => bout.id));
  }

  private async countLeft(
    tournamentId: string,
    setAside: ReadonlySet<string>,
    asIf?: AsIfBouts,
  ): Promise<number> {
    const notLeft = asIf ? [...setAside, ...asIf.over] : [...setAside];
    let query = this.db()
      .from('matches')
      .select('id, phases!inner(tournament_id)', { count: 'exact', head: true })
      .eq('phases.tournament_id', tournamentId)
      .not('status', 'in', '("completed","voided")');
    if (notLeft.length > 0) query = query.not('id', 'in', `(${notLeft.join(',')})`);
    const { count, error } = await query;
    if (error) throw databaseFailed('the count of matches', error);
    // No count is no answer: read as a bout left, so nothing completes on it.
    return (count ?? 1) + (asIf?.toFight.size ?? 0);
  }

  private async hasBouts(phaseId: string): Promise<boolean> {
    const { count, error } = await this.db()
      .from('matches')
      .select('id', { count: 'exact', head: true })
      .eq('phase_id', phaseId);
    if (error) throw databaseFailed('the count of matches', error);
    return (count ?? 0) > 0;
  }

  private async storedFormat(tournamentId: string): Promise<unknown> {
    const { data, error } = await this.db()
      .from('tournaments')
      .select('id, format_json')
      .eq('id', tournamentId)
      .maybeSingle();
    if (error) throw databaseFailed('the read of tournaments', error);
    return (data as { format_json?: unknown } | null)?.format_json ?? null;
  }

  /** Every phase of the Tournament, of every type, in one read. */
  private async phasesOf(tournamentId: string): Promise<PhaseRow[]> {
    const { data, error } = await this.db()
      .from('phases')
      .select('id, type, round, config_json')
      .eq('tournament_id', tournamentId);
    if (error) throw databaseFailed('the read of phases', error);
    return (data ?? []) as PhaseRow[];
  }

  private db(): Db {
    return this.supabase.service;
  }
}

/** The phases of the last part: the bracket's, the Swiss phase, or the last round's Pool phase. */
function phaseOfPart(phases: PhaseRow[], part: LastPart): PhaseRow[] {
  if (part.kind === 'bracket') return phases.filter(isElimination);
  if (part.kind === 'swiss') return phases.filter((phase) => phase.type === 'swiss');
  return phases.filter((phase) => phase.type === 'pool' && (phase.round ?? 1) === part.round);
}
