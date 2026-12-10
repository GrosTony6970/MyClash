import { Logger, NotFoundException } from '@nestjs/common';
import { teamOutStatusOf, type TeamOutStatus } from '@myclash/types/team-out';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import type { Cause } from '../matches/fighter-cause';
import type { OutSide } from '../matches/out-bouts';
import type { SupabaseService } from '../supabase/supabase.service';

/**
 * What is the team's own in "a team is out" (slice 8, Call 81): its status as the door reads and
 * writes it (`teams.out_status`, `out_since`, migration 0308), why its Matches are forfeited, and
 * the audit line. The bout half is `matches/out-bouts.ts`, one owner for a Fighter and a team.
 * The organiser's hand is the only cause (ruling 1338): a forfeit or a black card never puts a
 * team out, and `fighter-status.service.ts` and 0240 have no team path.
 */

type Client = SupabaseService['service'];

/** A team as the door reads it: its name for the audit line, its status and its spell out. */
export interface TeamOut {
  id: string;
  name: string;
  tournamentId: string;
  outStatus: TeamOutStatus | null;
  /** Set exactly while the team is out: 0308's `teams_out_since_follows_status`. */
  outSince: string | null;
}

/**
 * The reason a team's status forfeits carry (Call 82): Withdrawn as the Fighter's hand
 * (`voluntary`, ruling 110), Disqualified as the one forfeit rule whose default disqualifies
 * (`conduct_violation`). The outcome is the penalty ruleset's rule for that reason, a draw rule
 * included (ruling 1345). No record hangs off another.
 */
export const teamOutCause = (status: TeamOutStatus): Cause => ({
  reason: status === 'disqualified' ? 'conduct_violation' : 'voluntary',
  parentForfeitId: null,
});

/** The team as the side its status forfeits the bouts of. */
export const teamSideOf = (team: TeamOut): OutSide => ({
  kind: 'team',
  id: team.id,
  tournamentId: team.tournamentId,
  outSince: team.outSince,
});

interface TeamOutRow {
  id: string;
  name: string;
  tournament_id: string;
  out_status: unknown;
  out_since: string | null;
}

/** The team, when it is one of the Tournament's; else 404 (the shape of `teamOf`). */
export async function readTeamOut(
  db: Client,
  tournamentId: string,
  teamId: string,
): Promise<TeamOut> {
  const { data, error } = await db
    .from('teams')
    .select('id, name, tournament_id, out_status, out_since')
    .eq('id', teamId)
    .eq('tournament_id', tournamentId)
    .maybeSingle();
  if (error) throw databaseFailed('the read of teams', error);
  if (!data) throw new NotFoundException(`Team ${teamId} not found`);
  const row = data as TeamOutRow;
  return {
    id: row.id,
    name: row.name,
    tournamentId: row.tournament_id,
    outStatus: teamOutStatusOf(row.out_status),
    outSince: row.out_since ?? null,
  };
}

/**
 * The status write (Call 84 step 7): one update that compares the stored status with the one the
 * door read, so of two presses at once the second finds no row (Race 1). Null when it found none.
 * `out_since` is the server's now: it starts the spell out the put-back skip reads.
 */
export async function writeTeamOut(
  db: Client,
  team: TeamOut,
  outStatus: TeamOutStatus,
  expected: TeamOutStatus | null,
  now: string,
): Promise<TeamOut | null> {
  const update = db
    .from('teams')
    .update({ out_status: outStatus, out_since: now, updated_at: now })
    .eq('id', team.id)
    .eq('tournament_id', team.tournamentId);
  const compared =
    expected === null ? update.is('out_status', null) : update.eq('out_status', expected);
  const { data, error } = await compared.select('id, out_status, out_since').maybeSingle();
  if (error) throw databaseFailed('the write of teams', error);
  if (!data) return null;
  const row = data as Pick<TeamOutRow, 'out_status' | 'out_since'>;
  return { ...team, outStatus: teamOutStatusOf(row.out_status), outSince: row.out_since ?? null };
}

const logger = new Logger('TeamOutAudit');

/** One press as the audit log keeps it: who, on which Tournament, which team, from and to. */
export interface TeamOutAudit {
  actorUserId: string;
  tournamentId: string;
  /** The team's name: the payload names the team by it, never a person. */
  teamName: string;
  from: TeamOutStatus | null;
  to: TeamOutStatus | null;
}

/**
 * The audit line of a taken press (Call 88): `teams` keeps no "who", and one press forfeits a
 * whole team's Matches. Best effort, as `writeAcceptanceAudit`: the status is written by then,
 * and a press must not fail because logging did. A write that fails is said in our words.
 */
export async function writeTeamOutAudit(db: Client, audit: TeamOutAudit): Promise<void> {
  const notWritten = (reason: string) =>
    logger.warn(
      `The status audit of team ${audit.teamName} of Tournament ${audit.tournamentId} was not written (${reason}): ${String(audit.from)} to ${String(audit.to)}`,
    );
  try {
    const { error } = await insertAuditLog(db, {
      actorUserId: audit.actorUserId,
      action: 'tournament.team.out',
      entityType: 'tournament',
      entityId: audit.tournamentId,
      payload: { team: audit.teamName, from: audit.from, to: audit.to },
    });
    if (error) notWritten(databaseReason(error));
  } catch {
    notWritten('the write threw');
  }
}
