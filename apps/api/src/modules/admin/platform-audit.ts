import { Logger } from '@nestjs/common';
import { insertAuditLog, type AuditEntry } from '../../common/audit-log';
import { databaseReason } from '../../common/log-reason';
import type { SupabaseService } from '../supabase/supabase.service';

const logger = new Logger('PlatformAudit');

/**
 * The audit row of a change the platform console made. The change is done: a row that did not land is
 * logged, and never answered as a change that failed.
 */
export async function auditPlatformAction(
  supabase: SupabaseService,
  entry: AuditEntry,
): Promise<void> {
  const { error } = await insertAuditLog(supabase.service, entry);
  if (error) {
    logger.warn(
      `No audit row for ${entry.action} on ${entry.entityType}:${entry.entityId}: ${databaseReason(error)}`,
    );
  }
}
