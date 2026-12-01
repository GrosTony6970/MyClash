/**
 * erasure.service.ts — GDPR Art. 17, as MyClash defines it.
 *
 * THE POSTURE: erasure removes the person, not the competitor.
 *
 * Published competition results are a public record, so a fighter's NAME stays
 * attached to the brackets, standings and results they appear in — Art. 17(3)
 * provides for exactly this, and a bracket reading "Removed profile a1b2c3" is
 * a wrecked historical document. Everything that identifies them as a private
 * individual goes: contact details, date of birth, gender category, photo, biography,
 * social links, device telemetry, and their social graph.
 *
 * Callers who need the stronger guarantee — harassment, safeguarding, a
 * regulator's order — use `anonymiseGlobalPerson`, which additionally replaces
 * the name and rotates the slug. That is a deliberate super-admin action, never
 * the default.
 *
 * This service is the single owner of "what erasure means". AuthService calls
 * it; it must not grow a second, divergent copy there.
 */

import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { databaseReason } from '../../common/log-reason';
import { SupabaseService } from '../supabase/supabase.service';
import { deleteInstructorPhotoFolder } from '../workshops/workshop-instructor-photo';
import { eraseFightBookFlags, eraseFightBookRows } from './erasure-fightbook';
import {
  GLOBAL_PERSON_NULLED,
  PERSON_NULLED,
  containmentProbes,
  hashSlug,
  nulls,
  pseudonymFor,
  scrubPii,
  slugFor,
  WORKSHOP_INSTRUCTOR_NULLED,
} from './erasure-redaction';

export type RedactionCounts = Record<string, number>;

/** Two receipts' counts, table by table. */
function addCounts(a: RedactionCounts, b: RedactionCounts): RedactionCounts {
  const sum = { ...a };
  for (const [table, n] of Object.entries(b)) sum[table] = (sum[table] ?? 0) + n;
  return sum;
}

export interface AnonymiseResult {
  counts: RedactionCounts;
  /** sha256 of the rotated-away slug, so its old URL can answer 410 Gone. */
  previousSlugHash: string | null;
}

@Injectable()
export class ErasureService {
  private readonly logger = new Logger(ErasureService.name);

  constructor(private readonly supabase: SupabaseService) {}

  // ── Account deletion ────────────────────────────────────────────────────────

  /**
   * Redact everything erasure removes for `uid`, keeping names and results.
   *
   * Runs BEFORE the auth.users row is deleted so a mid-flight failure leaves the
   * account intact and the whole operation retryable. Every step is idempotent.
   */
  async redactSubject(uid: string): Promise<RedactionCounts> {
    const globalPersonIds = await this.idsWhere('global_persons', 'claimed_by_user_id', uid);
    const personIds = await this.idsWhere('persons', 'claimed_by_user_id', uid);
    // Before the profile update below clears `claimed_by_user_id`: the ids above
    // come from that column, so a retry after a failure here still finds them.
    const aimed = await this.deleteRowsAimedAt(globalPersonIds);
    // Before the profile update for the same reason.
    const workshopLines = await this.redactWorkshopLines(globalPersonIds);
    // Before it too. Not in deleteRowsAimedAt: the anonymisation runs that list, and keeps these.
    const fightBook = addCounts(
      await eraseFightBookRows(this.supabase.service, globalPersonIds),
      // Even with no claimed profile: the flags an unlinked account is the subject of.
      await eraseFightBookFlags(this.supabase.service, uid, globalPersonIds),
    );

    return {
      // Profile: strip the private individual, keep the competitor.
      global_persons: await this.update('global_persons', 'claimed_by_user_id', uid, {
        ...nulls(GLOBAL_PERSON_NULLED),
        account_deleted_at: new Date().toISOString(),
        claimed_by_user_id: null,
        // Slice 3 shows "Sparred N times" for fighters with FightBook on: not for an erased one.
        fightbook_enabled: false,
        updated_at: new Date().toISOString(),
      }),
      persons: await this.update('persons', 'claimed_by_user_id', uid, {
        ...nulls(PERSON_NULLED),
        claimed_by_user_id: null,
        claim_status: 'unclaimed',
      }),
      workshop_instructors: workshopLines,
      // Device telemetry: no historical value, delete outright.
      guest_sessions: await this.deleteIn('guest_sessions', 'person_id', personIds),
      ...addCounts(addCounts(await this.deleteOwnedRows(uid), aimed), fightBook),
      // Governance trail: keep the row, scrub the personal values.
      audit_log: await this.redactAuditPayloads(uid, globalPersonIds, personIds),
    };
  }

  /**
   * Rows owned outright by the subject: credentials, pending requests, their
   * outbound social graph, comms preferences and the photos they sent from their
   * personal space. All keyed by a single uid column, so they share one shape.
   * The photos must go here: their account link refuses the account's delete
   * (migration 0254), and the row trigger queues their images for the bucket.
   */
  private async deleteOwnedRows(uid: string): Promise<RedactionCounts> {
    const OWNED: readonly [table: string, column: string][] = [
      ['global_person_claim_tokens', 'user_id'],
      ['global_person_claim_requests', 'user_id'],
      ['person_email_change_requests', 'user_id'],
      ['follows', 'follower_user_id'],
      ['directory_follows', 'follower_user_id'],
      ['organization_follows', 'follower_user_id'],
      ['notification_preferences', 'user_id'],
      ['push_subscriptions', 'user_id'],
      ['event_photos', 'uploader_user_id'],
    ];
    const counts: RedactionCounts = {};
    for (const [table, column] of OWNED) {
      counts[table] = await this.deleteWhere(table, column, uid);
    }
    return counts;
  }

  /**
   * Other people's rows aimed at the erased profiles (rulings 113, 113a): claim
   * links, claim requests and follows. Erasure hides the profile, so nobody can
   * see or act on them again, yet they still name it. A merge keeps the claim
   * links and requests (it can be undone) and moves the follows to the surviving
   * profile, keeping only a follower's duplicate (ruling 116).
   */
  private async deleteRowsAimedAt(globalPersonIds: string[]): Promise<RedactionCounts> {
    const AIMED: readonly [table: string, column: string][] = [
      ['global_person_claim_tokens', 'global_person_id'],
      ['global_person_claim_requests', 'global_person_id'],
      ['directory_follows', 'followed_global_person_id'],
    ];
    const counts: RedactionCounts = {};
    for (const [table, column] of AIMED) {
      counts[table] = await this.deleteIn(table, column, globalPersonIds);
    }
    return counts;
  }

  /**
   * Art. 5(2) accountability receipt. Stores a hash, never the uid: retaining an
   * identifier for someone who asked to be forgotten would defeat the exercise,
   * while the hash still answers "was this account erased, and when".
   */
  async recordErasure(
    subjectId: string,
    kind: 'account_deletion' | 'admin_anonymisation',
    counts: RedactionCounts,
    previousSlugHash: string | null = null,
  ): Promise<void> {
    const subjectHash = createHash('sha256').update(subjectId).digest('hex');
    const { error } = await this.supabase.service.from('erasure_log').insert({
      subject_hash: subjectHash,
      kind,
      redacted_tables: counts,
      previous_slug_hash: previousSlugHash,
    });
    // Best-effort: a missing receipt must not strand a completed erasure, but it
    // is a compliance gap, so it is logged loudly rather than swallowed.
    if (error) this.logger.error(`erasure receipt failed (${kind}): ${databaseReason(error)}`);
  }

  // ── Super-admin anonymisation ───────────────────────────────────────────────

  /**
   * The escape hatch: everything `redactSubject` does, plus replacing the name
   * and rotating the slug so the person is no longer identifiable from the
   * public record at all.
   *
   * Slug rotation deliberately breaks old URLs — that is the point when the
   * problem is a cached search result carrying the name. No old→new mapping is
   * kept: such a table would store the identifying slug forever.
   */
  async anonymiseGlobalPerson(globalPersonId: string): Promise<AnonymiseResult> {
    const counts: RedactionCounts = {};
    const pseudonym = pseudonymFor(globalPersonId);

    // Capture the outgoing slug BEFORE the update, so the old public URL can
    // answer 410 Gone. Only its hash is kept — the slug embeds the name.
    // Returned rather than stashed on the instance: this is a singleton, and a
    // field would race between concurrent anonymisations.
    const { data: existing, error } = await this.supabase.service
      .from('global_persons')
      .select('slug, claimed_by_user_id')
      .eq('id', globalPersonId)
      .maybeSingle();
    // Her photos are found by this read (ruling 462): a failure stops here, retryable, rather
    // than renaming her and leaving her photos under her name.
    if (error) throw new Error(`anonymise global_persons: ${error.message}`);
    const profile = existing as { slug?: string; claimed_by_user_id?: string | null } | null;
    const previousSlug = profile?.slug ?? null;

    counts['global_persons'] = await this.update('global_persons', 'id', globalPersonId, {
      ...nulls(GLOBAL_PERSON_NULLED),
      display_name: pseudonym,
      given_name: pseudonym,
      family_name: '',
      slug: slugFor(globalPersonId),
      account_deleted_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    const personIds = await this.idsWhere('persons', 'global_person_id', globalPersonId);
    counts['persons'] = await this.update('persons', 'global_person_id', globalPersonId, {
      ...nulls(PERSON_NULLED),
      given_name: pseudonym,
      family_name: '',
    });
    counts['guest_sessions'] = await this.deleteIn('guest_sessions', 'person_id', personIds);
    counts['workshop_instructors'] = await this.redactWorkshopLines([globalPersonId], pseudonym);
    Object.assign(counts, await this.deleteRowsAimedAt([globalPersonId]));
    // Her personal-space photos carry the old name (ruling 462). The account link survives the
    // update above, so they are still found by it.
    const account = profile?.claimed_by_user_id;
    if (account)
      counts['event_photos'] = await this.deleteWhere('event_photos', 'uploader_user_id', account);

    return { counts, previousSlugHash: previousSlug ? hashSlug(previousSlug) : null };
  }

  /**
   * True when `slug` was rotated away by an anonymisation, so the public
   * fighter route can answer 410 Gone rather than a bare 404.
   *
   * 410 is the correct semantic for intentionally-removed content and search
   * engines drop it faster than a 404 — which is the point when the reason for
   * anonymising was a cached result carrying the person's name.
   */
  async isRetiredSlug(slug: string): Promise<boolean> {
    const { data, error } = await this.supabase.service
      .from('erasure_log')
      .select('id')
      .eq('previous_slug_hash', hashSlug(slug))
      .limit(1);
    if (error) return false;
    return (data ?? []).length > 0;
  }

  // ── Audit payload redaction ─────────────────────────────────────────────────

  /**
   * Scrub the subject's personal values out of audit payloads, keeping the row,
   * its action, entity and timestamp so the governance trail stays intact.
   *
   * Candidate rows are found three ways: the subject as actor, the subject as
   * the row's entity, and containment matches for their ids nested inside a
   * payload. That last set is bounded by a documented key list rather than an
   * unindexable scan for a value at any key — the GIN index added in 0161 makes
   * each containment probe cheap.
   */
  private async redactAuditPayloads(
    uid: string,
    globalPersonIds: string[],
    personIds: string[],
  ): Promise<number> {
    const rows = await this.findAuditRowsAbout(uid, globalPersonIds, personIds);

    let redacted = 0;
    for (const row of rows.values()) {
      const original = row['payload_json'];
      if (original === null || original === undefined) continue;
      const scrubbed = scrubPii(original, 0);
      // Skip the write when nothing changed, so untouched payloads keep their
      // original bytes rather than being rewritten by a no-op update.
      if (JSON.stringify(scrubbed) === JSON.stringify(original)) continue;
      const { error } = await this.supabase.service
        .from('audit_log')
        .update({ payload_json: scrubbed })
        .eq('id', row['id'] as string);
      if (error) {
        this.logger.error(
          `audit redaction failed for ${String(row['id'])}: ${databaseReason(error)}`,
        );
        continue;
      }
      redacted += 1;
    }
    return redacted;
  }

  /** Candidate audit rows, deduped by id across the three lookup strategies. */
  private async findAuditRowsAbout(
    uid: string,
    globalPersonIds: string[],
    personIds: string[],
  ): Promise<Map<string, Record<string, unknown>>> {
    const rows = new Map<string, Record<string, unknown>>();
    const absorb = (data: unknown): void => {
      for (const row of (data ?? []) as Record<string, unknown>[]) {
        rows.set(String(row['id']), row);
      }
    };
    const query = () => this.supabase.service.from('audit_log').select('id, action, payload_json');

    const { data: byActor } = await query().eq('actor_user_id', uid);
    absorb(byActor);

    const { data: byEntity } = await query().in('entity_id', [
      uid,
      ...globalPersonIds,
      ...personIds,
    ]);
    absorb(byEntity);

    for (const probe of containmentProbes(uid, globalPersonIds, personIds)) {
      const { data } = await query().contains('payload_json', probe);
      absorb(data);
    }
    return rows;
  }

  /**
   * What a Workshop says about the person, over their profile (rulings 556, 560): a bio, a club
   * line and a photo written for one Workshop, the photo's files included. Found by the profile
   * ids (a retry finds the same lines: they stay), so `redactSubject` runs
   * it before the profile update clears the column those ids come from: a failure stays
   * retryable. `rename` (an anonymisation's pseudonym) replaces the name the lines show on the
   * public Workshop pages, in the same write (578); an account's deletion keeps the name.
   */
  private async redactWorkshopLines(globalPersonIds: string[], rename?: string): Promise<number> {
    if (globalPersonIds.length === 0) return 0;
    // The columns first, then the files: a photo uploaded between the two may set its link again,
    // but its file goes with the folder, so no photo of the person survives. A storage failure
    // throws; the lines stay, found again by a retry.
    const { data, error } = await this.supabase.service
      .from('workshop_instructors')
      .update({
        ...nulls(WORKSHOP_INSTRUCTOR_NULLED),
        ...(rename ? { display_name: rename } : {}),
      })
      .in('global_person_id', globalPersonIds)
      .select('id');
    if (error) throw new Error(`redact workshop_instructors: ${error.message}`);
    const lines = (data ?? []) as { id: string }[];
    for (const { id } of lines) {
      await deleteInstructorPhotoFolder(this.supabase.service.storage, id);
    }
    return lines.length;
  }

  // ── Supabase helpers ────────────────────────────────────────────────────────

  private async idsWhere(table: string, column: string, value: string): Promise<string[]> {
    const { data, error } = await this.supabase.service.from(table).select('id').eq(column, value);
    if (error) throw new Error(`${table}.${column}: ${error.message}`);
    return ((data ?? []) as { id: string }[]).map((row) => row.id);
  }

  private async update(
    table: string,
    column: string,
    value: string,
    patch: Record<string, unknown>,
  ): Promise<number> {
    const { data, error } = await this.supabase.service
      .from(table)
      .update(patch)
      .eq(column, value)
      .select('id');
    if (error) throw new Error(`redact ${table}: ${error.message}`);
    return (data ?? []).length;
  }

  private async deleteWhere(table: string, column: string, value: string): Promise<number> {
    const { data, error } = await this.supabase.service
      .from(table)
      .delete()
      .eq(column, value)
      .select('id');
    if (error) throw new Error(`delete ${table}: ${error.message}`);
    return (data ?? []).length;
  }

  private async deleteIn(table: string, column: string, values: string[]): Promise<number> {
    if (values.length === 0) return 0;
    const { data, error } = await this.supabase.service
      .from(table)
      .delete()
      .in(column, values)
      .select('id');
    if (error) throw new Error(`delete ${table}: ${error.message}`);
    return (data ?? []).length;
  }
}
