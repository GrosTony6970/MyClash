import { Logger, NotFoundException } from '@nestjs/common';
import { teamOutStatusOf, type TeamOutStatus } from '@myclash/types/team-out';
import { insertAuditLog } from '../../common/audit-log';
import { databaseFailed } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { readEveryRowById } from '../../common/read-every-row-by-id';
import type { Cause } from '../matches/fighter-cause';
import { REPAIR_RECORD_COLUMNS } from '../matches/forfeit-side';
import type { OutSide } from '../matches/out-bouts';
import { orRefused } from '../phases/entrant-reads';
import type { SupabaseService } from '../supabase/supabase.service';

/**
 * What is the team's own in "a team is out" (slice 8, Call 81): its status as the door reads and
 * writes it (`teams.out_status`, `out_since`, migration 0308), why its Matches are forfeited, which
 * records come back with it and which out teams then face it (Call 86), and the audit line. The
 * bout half is `matches/out-bouts.ts`, one owner for a Fighter and a team. The organiser's hand
 * is the only cause (ruling 1338): a forfeit or a black card never puts a team out, and
 * `fighter-status.service.ts` and 0240 have no team path.
 */

type Client = SupabaseService['service'];
type Row = Record<string, unknown>;

/** A team as its Matches follow it: its status and its spell out. */
export interface TeamSpell {
  id: string;
  tournamentId: string;
  outStatus: TeamOutStatus | null;
  /** Set exactly while the team is out: 0308's `teams_out_since_follows_status`. */
  outSince: string | null;
}

/** A team as the door reads it: its spell, and its name for the audit line. */
export interface TeamOut extends TeamSpell {
  name: string;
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
export const teamSideOf = (team: TeamSpell): OutSide => ({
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
  return teamOutOf(data as TeamOutRow);
}

/** A team row as the door and the follow read it. */
function teamOutOf(row: TeamOutRow): TeamOut {
  return {
    id: row.id,
    name: row.name,
    tournamentId: row.tournament_id,
    outStatus: teamOutStatusOf(row.out_status),
    outSince: row.out_since ?? null,
  };
}

/**
 * Every team out of the Tournament, by id, page after page (the follow after a Pool writer,
 * ruling 1375). None out: one read.
 */
export async function outTeamsOf(db: Client, tournamentId: string): Promise<TeamOut[]> {
  const { rows } = await orRefused(
    readEveryRowById<Row>((after) => {
      const query = db
        .from('teams')
        .select<string, Row>('id, name, tournament_id, out_status, out_since')
        .eq('tournament_id', tournamentId)
        .not('out_status', 'is', null)
        .order('id', { ascending: true });
      return (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
    }),
  );
  return rows.map((row) => teamOutOf(row as unknown as TeamOutRow));
}

/**
 * The status write (Call 84 step 7): one update that compares the stored status with the one the
 * door read, so of two presses at once the second finds no row (Race 1). Null when it found none.
 * Going out, `out_since` is the server's now: it starts the spell out the put-back skip reads.
 * Coming back (`outStatus` null), it is null: 0308 ties it to the status.
 */
export async function writeTeamOut(
  db: Client,
  team: TeamOut,
  outStatus: TeamOutStatus | null,
  expected: TeamOutStatus | null,
  now: string,
): Promise<TeamOut | null> {
  const update = db
    .from('teams')
    .update({ out_status: outStatus, out_since: outStatus === null ? null : now, updated_at: now })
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

/** What `bringBackRecords` reads of a record: the repair's columns and the state it found. */
const STATUS_RECORD_COLUMNS = `${REPAIR_RECORD_COLUMNS}, previous_match_state`;

/**
 * The records the team's status wrote that still stand (Call 86): its live automatic records in
 * the Tournament. Not a hand forfeit (`auto_created` false): a person wrote it, and it stays. Not
 * a record an organiser voided by hand during the spell: its bout stays as she left it.
 */
export async function liveStatusRecords(db: Client, team: TeamSpell): Promise<Row[]> {
  const { data, error } = await db
    .from('match_forfeits')
    .select(STATUS_RECORD_COLUMNS)
    .eq('tournament_id', team.tournamentId)
    .eq('forfeiting_team_id', team.id)
    .eq('auto_created', true)
    .is('voided_at', null);
  if (error) throw databaseFailed('the read of match_forfeits', error);
  return (data ?? []) as Row[];
}

/**
 * The teams out of the Tournament that face `teamId` on these bouts. A bout put back faces two
 * teams, and the follow that put it back followed one: the other, out, still forfeits it (the
 * Fighter's `outOpponents`), each with the bouts it faces it on (`facing`). Reads nothing when no bout
 * was put back.
 */
export async function outOpponentTeams(
  db: Client,
  teamId: string,
  matchIds: string[],
): Promise<Array<TeamSpell & { facing: string[] }>> {
  if (matchIds.length === 0) return [];
  const bouts = await db
    .from('matches')
    .select('id, red_team_id, blue_team_id')
    .in('id', [...new Set(matchIds)]);
  if (bouts.error) throw databaseFailed('the read of matches', bouts.error);
  const others = new Map<string, string[]>();
  for (const bout of (bouts.data ?? []) as Row[]) {
    for (const id of [bout['red_team_id'], bout['blue_team_id']]) {
      if (typeof id !== 'string' || id === teamId) continue;
      others.set(id, [...(others.get(id) ?? []), bout['id'] as string]);
    }
  }
  if (others.size === 0) return [];
  const { data, error } = await db
    .from('teams')
    .select('id, tournament_id, out_status, out_since')
    .in('id', [...others.keys()])
    .not('out_status', 'is', null);
  if (error) throw databaseFailed('the read of teams', error);
  return ((data ?? []) as Omit<TeamOutRow, 'name'>[]).map((row) => ({
    id: row.id,
    tournamentId: row.tournament_id,
    outStatus: teamOutStatusOf(row.out_status),
    outSince: row.out_since ?? null,
    facing: others.get(row.id) ?? [],
  }));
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
