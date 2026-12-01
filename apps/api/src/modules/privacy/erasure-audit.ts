/**
 * erasure-audit.ts — what an erasure does to the audit trail about the person. The one owner: an
 * account deletion and a super admin's anonymisation both go through it.
 */

import { Logger } from '@nestjs/common';
import { reportDatabaseFault } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import type { SupabaseService } from '../supabase/supabase.service';
import { containmentProbes, scrubPii } from './erasure-redaction';

const logger = new Logger('ErasureAudit');

/** Who is erased: their account (null when no account claimed the profile), profiles, roster rows. */
export interface ErasedSubject {
  uid: string | null;
  globalPersonIds: string[];
  personIds: string[];
}

/**
 * Scrub the subject's personal values out of audit payloads, keeping the row,
 * its action, entity and timestamp so the governance trail stays intact.
 *
 * Candidate rows are found three ways: the subject as actor, the subject as
 * the row's entity, and containment matches for their ids nested inside a
 * payload. That last set is bounded by a documented key list rather than an
 * unindexable scan for a value at any key — the GIN index added in 0161 makes
 * each containment probe cheap.
 *
 * Best effort: a failure is logged and the rest goes on, because the erasure beside it is done.
 */
export async function redactAuditPayloads(
  db: SupabaseService['service'],
  subject: ErasedSubject,
): Promise<number> {
  const rows = await findAuditRowsAbout(db, subject);

  let redacted = 0;
  for (const row of rows.values()) {
    const original = row['payload_json'];
    if (original === null || original === undefined) continue;
    const scrubbed = scrubPii(original, 0);
    // Skip the write when nothing changed, so untouched payloads keep their
    // original bytes rather than being rewritten by a no-op update.
    if (JSON.stringify(scrubbed) === JSON.stringify(original)) continue;
    const { error } = await db
      .from('audit_log')
      .update({ payload_json: scrubbed })
      .eq('id', row['id'] as string);
    if (error) {
      logger.error(`audit redaction failed for ${String(row['id'])}: ${databaseReason(error)}`);
      continue;
    }
    redacted += 1;
  }
  return redacted;
}

/** Candidate audit rows, deduped by id across the three lookup strategies. */
async function findAuditRowsAbout(
  db: SupabaseService['service'],
  { uid, globalPersonIds, personIds }: ErasedSubject,
): Promise<Map<string, Record<string, unknown>>> {
  const rows = new Map<string, Record<string, unknown>>();
  const query = () => db.from('audit_log').select('id, action, payload_json');
  const reads = [
    ...(uid ? [query().eq('actor_user_id', uid)] : []),
    query().in('entity_id', [...(uid ? [uid] : []), ...globalPersonIds, ...personIds]),
    ...containmentProbes(uid, globalPersonIds, personIds).map((probe) =>
      query().contains('payload_json', probe),
    ),
  ];
  for (const read of reads) {
    const { data, error } = await read;
    if (error) reportDatabaseFault('the read of audit_log', error, 'erasure');
    for (const row of (data ?? []) as Record<string, unknown>[]) rows.set(String(row['id']), row);
  }
  return rows;
}
