import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { insertAuditLog } from '../../../common/audit-log';
import { databaseReason } from '../../../common/log-reason';

const logger = new Logger('TeamAcceptanceAudit');

/** One acceptance as the audit log keeps it: who, on which Tournament and team, which kinds. */
export interface AcceptanceAudit {
  actorUserId: string;
  tournamentId: string;
  teamId: string;
  /** The team's name: the payload names the team by it, never by a person. */
  teamName: string;
  kinds: readonly string[];
}

/**
 * The audit line of an acceptance (Call 45): "Accept as it is" (the route) and "Save and accept"
 * (the members write's `accept`) write the same line, through this one helper. The payload is
 * `{ team, kinds }`: the team's name and the kinds, no person. Best effort, as the fork's audit
 * (`writeForkAudit`): an acceptance must not fail because logging did. A write that fails is said
 * in our words, with the ids and the kinds.
 */
export async function writeAcceptanceAudit(
  db: SupabaseClient,
  audit: AcceptanceAudit,
): Promise<void> {
  const notWritten = (reason: string) =>
    logger.warn(
      `The acceptance audit of team ${audit.teamId} of Tournament ${audit.tournamentId} was not written (${reason}): kinds ${audit.kinds.join(', ')}`,
    );
  try {
    const { error } = await insertAuditLog(db, {
      actorUserId: audit.actorUserId,
      action: 'tournament.team_rules.accept',
      entityType: 'tournament',
      entityId: audit.tournamentId,
      payload: { team: audit.teamName, kinds: audit.kinds },
    });
    if (error) notWritten(databaseReason(error));
  } catch {
    notWritten('the write threw');
  }
}
