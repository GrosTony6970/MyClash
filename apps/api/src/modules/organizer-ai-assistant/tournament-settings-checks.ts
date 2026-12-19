/**
 * tournament-settings-checks.ts — what MyClash refuses in a change of a Tournament's settings,
 * asked of its owners before any write (slice S5; ruling 1059.5; review M1, M2, M3). Claude's
 * settings tool asks it before it drafts, and Apply before its claim and again at the write
 * (`tournament-settings-action.ts`), never a copy of a rule:
 *
 * 1. A ruleset move once the Tournament started: the audited re-pin is MyClash's. Asked through the
 *    owner's clock (`clockLocks(tournamentClockOf(…))`) before the owner's 403 can surface, as the
 *    409 `tournament_started_ruleset`, which the page words.
 * 2. The refusals only a trigger makes, asked through the owner's reads: a change of kind once the
 *    Tournament holds an entrant (`countTournamentEntrants`) or has Pools or a bracket (its
 *    phases), a switch to team while a League link is requested or approved (0288's
 *    `league_link_blocks_team`, read here as its trigger reads it), and a format of fewer pool
 *    rounds than exist (its Pool phases). Each is the trigger's own 409 (`kindTriggerRefusal`).
 * 3. The settings save itself with `checkOnly` (`updateTournament`): every check up to its write.
 *    Its refusals keep their code (`code`, else `reason`, review M1) and their sentence, nothing
 *    else of the body (a `phaseId` never passes). A Tournament gone is "not as shown"; a refusal
 *    with no code (a ruleset or a weapon retired since) is too. Its 403 (the admin bar) is thrown.
 */
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { clockLocks } from '@myclash/rulesets';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { TournamentFormat } from '@myclash/types/tournament-format';
import { databaseFailed } from '../../common/database-failed';
import { kindTriggerRefusal } from '../../common/entrant-kind-refusal';
import type { UpdateTournamentDto } from '../events/dto/events.dto';
import type { EventsService } from '../events/events.service';
import { tournamentClockOf } from '../events/tournament-clock';
import { countTournamentEntrants } from '../events/tournament-kind';
import { tournamentPhasesOf } from '../events/tournament-phases';
import { poolPhasesOf } from '../phases/pool-phases';
import type { RowMisfit } from './row-actions';

/** A Tournament as the settings draft reads it (`TOURNAMENT_SETTINGS_SELECT`). */
export type SettingsRow = Record<string, unknown> & { id: string; name: string };

/** The 409 of a ruleset move once the Tournament started: its words, said by the page too. */
export const RULESET_STARTED = {
  code: 'tournament_started_ruleset',
  message:
    'This Tournament has started, so its ruleset moves only through the audited re-pin in MyClash.',
} as const;

const asMisfit = (refused: ConflictException): RowMisfit => {
  const body = refused.getResponse() as { reason: string; message: string };
  return { conflict: { code: body.reason, message: body.message } };
};

/** Whether a League link keeps the Tournament individual: requested or approved (0288's rule). */
async function hasLiveLeagueLink(db: SupabaseClient, tournamentId: string): Promise<boolean> {
  const { data, error } = await db
    .from('league_tournament_links')
    .select('id')
    .eq('tournament_id', tournamentId)
    .in('status', ['requested', 'approved'])
    .limit(1);
  if (error) throw databaseFailed('the read of league_tournament_links', error);
  return (data ?? []).length > 0;
}

/** The refusals only a trigger makes, asked through the owner's reads; null: none. */
async function triggerMisfit(
  db: SupabaseClient,
  row: SettingsRow,
  changes: Record<string, unknown>,
): Promise<RowMisfit | null> {
  const kind = changes['entrantKind'];
  if (kind !== undefined && kind !== row['entrant_kind']) {
    if ((await countTournamentEntrants(db, row.id)) > 0) {
      return asMisfit(kindTriggerRefusal('entrant_kind_settled'));
    }
    if ((await tournamentPhasesOf(db, row.id)).types.length > 0) {
      return asMisfit(kindTriggerRefusal('kind_locked_by_phase'));
    }
    if (kind === 'team' && (await hasLiveLeagueLink(db, row.id))) {
      return asMisfit(kindTriggerRefusal('league_link_blocks_team'));
    }
  }
  const format = changes['format'] as TournamentFormat | undefined;
  if (format !== undefined) {
    const rounds = (await poolPhasesOf(db, row.id)).map((phase) => phase.round);
    if (Math.max(0, ...rounds) > format.poolRounds) {
      return asMisfit(kindTriggerRefusal('format_below_rounds'));
    }
  }
  return null;
}

/** An owner's refusal as a misfit (review M1); anything else is thrown. */
function ownerMisfit(refused: unknown): RowMisfit {
  if (refused instanceof NotFoundException) return { changed: true };
  if (refused instanceof ConflictException || refused instanceof BadRequestException) {
    const body = refused.getResponse() as { code?: unknown; reason?: unknown; message?: unknown };
    const code = body.code ?? body.reason;
    if (typeof code === 'string') return { conflict: { code, message: String(body.message) } };
    if (refused instanceof BadRequestException) return { changed: true };
  }
  throw refused;
}

/**
 * Why MyClash would refuse `changes` to the Tournament `row` now, asked of its owners with no
 * write; null: the save would run. `changes` holds the save's names, and only real changes.
 */
export async function settingsMisfit(
  db: SupabaseClient,
  events: EventsService,
  row: SettingsRow,
  changes: Record<string, unknown>,
  actorUserId: string,
): Promise<RowMisfit | null> {
  const moves = changes['rulesetCode'] !== undefined || changes['rulesetVersion'] !== undefined;
  if (moves && clockLocks(await tournamentClockOf(db, row.id))) {
    return { conflict: { ...RULESET_STARTED } };
  }
  const trigger = await triggerMisfit(db, row, changes);
  if (trigger) return trigger;
  try {
    const dto = changes as UpdateTournamentDto;
    await events.updateTournament(row.id, dto, actorUserId, { checkOnly: true });
    return null;
  } catch (refused) {
    return ownerMisfit(refused);
  }
}
