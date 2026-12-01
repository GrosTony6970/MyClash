import { NotFoundException } from '@nestjs/common';
import type { SupabaseService } from '../supabase/supabase.service';
import { FOUGHT_STATUSES } from '../matches/fought-match';
import { parseSwissConfig, type SwissConfig } from './dto/swiss-config.dto';
import { databaseFailed } from '../../common/database-failed';

/**
 * Read and write `phases.config_json` for a Swiss phase.
 *
 * One accessor pair so the two services that own parts of the lifecycle
 * (SwissService for generation and configuration, SwissFinaliseService for
 * freezing) cannot drift on how the blob is read or how a failed write is
 * detected.
 */

/**
 * Write the whole config back.
 *
 * Fail-loud: `select().maybeSingle()` returning null means the WHERE matched no
 * row, which is a 404 rather than a success. An update that silently persists
 * nothing is the failure mode that let manual-assign PATCHes return 200 with no
 * row written.
 */
export async function writeSwissConfig(
  supabase: SupabaseService,
  phaseId: string,
  config: SwissConfig,
): Promise<void> {
  const { data, error } = await supabase.service
    .from('phases')
    .update({ config_json: config })
    .eq('id', phaseId)
    .select('id')
    .maybeSingle();
  if (error) throw databaseFailed('the write of phases', error);
  if (!data) throw new NotFoundException(`Phase ${phaseId} not found`);
}

/** Re-read a phase's config. Null when the phase is gone or misconfigured. */
export async function readSwissConfig(
  supabase: SupabaseService,
  phaseId: string,
): Promise<SwissConfig | null> {
  const { data, error } = await supabase.service
    .from('phases')
    .select('config_json')
    .eq('id', phaseId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of phases', error);
  return parseSwissConfig((data as { config_json?: unknown } | null)?.config_json);
}

/**
 * Does this tournament have a bracket seeded from the given Swiss phase with a
 * bout already under way?
 *
 * The question `unfinalise` has to answer before it will resume: that bracket's
 * round 1 IS this phase's final ranking, so changing the ranking underneath a
 * tournament already being fought is not recoverable. A fault is not "no", so.
 */
export async function hasStartedDownstreamBracket(
  supabase: SupabaseService,
  tournamentId: string,
  swissPhaseId: string,
): Promise<boolean> {
  const { data: phases, error } = await supabase.service
    .from('phases')
    .select('id, type, config_json')
    .eq('tournament_id', tournamentId)
    .in('type', ['single_elim', 'double_elim']);
  if (error) throw databaseFailed('the read of phases', error);

  for (const row of (phases ?? []) as Array<Record<string, unknown>>) {
    const config = (row['config_json'] ?? {}) as Record<string, unknown>;
    const seededFromSwiss =
      config['seedingStrategy'] === 'by-swiss-rank' || config['sourcePhaseId'] === swissPhaseId;
    if (!seededFromSwiss) continue;

    if (await hasFoughtBout(supabase, row['id'] as string)) return true;
  }
  return false;
}

/** The Tournament's Swiss phase. A fault is not "none": a second one would be written beside it. */
export async function findSwissPhase(
  supabase: SupabaseService,
  tournamentId: string,
): Promise<string | null> {
  const { data, error } = await supabase.service
    .from('phases')
    .select('id')
    .eq('tournament_id', tournamentId)
    .eq('type', 'swiss')
    .maybeSingle();
  if (error) throw databaseFailed('the read of phases', error);
  return (data as { id?: string } | null)?.id ?? null;
}

/**
 * Is any bout in this phase being fought, or fought?
 *
 * FOUGHT_STATUSES, not `.neq('status','scheduled')`. The old spelling counted
 * a VOIDED bout as under way, and voided is the one status that is neither
 * scheduled nor in play: a phase whose only activity had already been undone
 * could not be regenerated even with `?force=true`, and an unfinalise was
 * refused with no route forward for the organiser.
 *
 * The set rather than `hasBeenFought`, because this is an existence probe:
 * `.limit(1)` has to stay, and calling the predicate would mean loading every
 * match in the phase to filter it in JS.
 *
 * A fault is not "none fought": the phase delete takes its rounds, bouts and hits.
 */
export async function hasFoughtBout(supabase: SupabaseService, phaseId: string): Promise<boolean> {
  const { data, error } = await supabase.service
    .from('matches')
    .select('id')
    .eq('phase_id', phaseId)
    .in('status', [...FOUGHT_STATUSES])
    .limit(1);
  if (error) throw databaseFailed('the read of matches', error);
  return ((data ?? []) as unknown[]).length > 0;
}
