/**
 * erasure-audit.ts — what an erasure does to the audit trail about the person. The one owner: an
 * account deletion and a super admin's anonymisation both go through it.
 */

import { Logger } from '@nestjs/common';
import { reportDatabaseFault } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { SupabaseService } from '../supabase/supabase.service';
import { reachesNothing, type ErasureReach } from './erasure-reach';
import { containmentProbes, scrubPii, type RedactionCounts } from './erasure-redaction';

const logger = new Logger('ErasureAudit');

/** Who is erased: their account, profiles, roster rows. */
export interface ErasedSubject {
  /** Null when no account claimed the profile. The rows about it are scrubbed, by either erasure. */
  uid: string | null;
  /**
   * The rows the account only WROTE, too: an account deletion. An anonymised person's account stays
   * in use, and what it wrote is about other people (ruling 1268).
   */
  scrubAsActor: boolean;
  globalPersonIds: string[];
  personIds: string[];
}

/**
 * Scrub the subject's personal values out of audit payloads, keeping the row,
 * its action, entity and timestamp so the governance trail stays intact.
 *
 * Candidate rows are found three ways: the subject's account as actor, the subject as
 * the row's entity, and containment matches for their ids nested inside a
 * payload. That last set is bounded by a documented key list rather than an
 * unindexable scan for a value at any key — the GIN index added in 0161 makes
 * each containment probe cheap.
 *
 * Best effort: a failure is logged and the rest goes on, because no failure here may stop the erasure
 * beside it. It is counted too (`audit_log.failed`, the reads and writes that failed): the receipt
 * never claims a scrub that did not happen. An erasure that throws after it writes no receipt, and
 * loses its count: the next run counts what it finds then (the log keeps each failure).
 */
export async function redactAuditPayloads(
  db: SupabaseService['service'],
  subject: ErasedSubject,
): Promise<{ audit_log: number; 'audit_log.failed': number }> {
  const { rows, failed: unread } = await findAuditRowsAbout(db, subject);

  let redacted = 0;
  let failed = unread;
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
      failed += 1;
      continue;
    }
    redacted += 1;
  }
  return { audit_log: redacted, 'audit_log.failed': failed };
}

/** The payloads about these profiles and Event rows, and nothing the account wrote. */
export async function redactAuditAbout(
  db: SupabaseService['service'],
  reach: ErasureReach,
): Promise<RedactionCounts> {
  if (reachesNothing(reach)) return {};
  return redactAuditPayloads(db, { uid: null, scrubAsActor: false, ...reach });
}

/** Candidate audit rows, deduped by id across the three lookup strategies. */
async function findAuditRowsAbout(
  db: SupabaseService['service'],
  { uid, scrubAsActor, globalPersonIds, personIds }: ErasedSubject,
): Promise<{ rows: Map<string, Record<string, unknown>>; failed: number }> {
  const rows = new Map<string, Record<string, unknown>>();
  const entities = [...(uid ? [uid] : []), ...globalPersonIds, ...personIds];
  const reads = [
    ...(uid && scrubAsActor ? [() => auditRows(db).eq('actor_user_id', uid)] : []),
    () => auditRows(db).in('entity_id', entities),
    ...containmentProbes(uid, globalPersonIds, personIds).map(
      (probe) => () => auditRows(db).contains('payload_json', probe),
    ),
  ];
  let failed = 0;
  for (const read of reads) {
    const found = await everyPage(read);
    for (const row of found.rows) rows.set(String(row['id']), row);
    if (found.cut) failed += 1;
  }
  return { rows, failed };
}

const auditRows = (db: SupabaseService['service']) =>
  db.from('audit_log').select('id, action, payload_json');

/** Every row of one read: page after page by id, until one is empty. `cut`: a page failed. */
async function everyPage(
  read: () => ReturnType<typeof auditRows>,
): Promise<{ rows: Record<string, unknown>[]; cut: boolean }> {
  const rows: Record<string, unknown>[] = [];
  for (;;) {
    const page = read().order('id', { ascending: true }).limit(READ_PAGE);
    const last = rows.at(-1);
    const { data, error } = await (last ? page.gt('id', last['id']) : page);
    if (error) reportDatabaseFault('the read of audit_log', error, 'erasure');
    if (error || !data || data.length === 0) return { rows, cut: Boolean(error) };
    rows.push(...(data as Record<string, unknown>[]));
  }
}
