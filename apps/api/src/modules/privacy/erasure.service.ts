/**
 * erasure.service.ts — GDPR Art. 17, as MyClash defines it.
 *
 * THE POSTURE: erasure removes the person, not the competitor.
 *
 * Published competition results are a public record, so a fighter's NAME stays
 * attached to the brackets, standings and results they appear in — Art. 17(3)
 * provides for exactly this, and a bracket reading "Anonym. 1a2b3c4d" is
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
import { reportDatabaseFault } from '../../common/database-failed';
import { databaseReason } from '../../common/log-reason';
import { SupabaseService } from '../supabase/supabase.service';
import { closeDraftsHolding, closeDraftsOfAccount, closeDraftsOfProfiles } from './draft-addresses';
import {
  eraseFromDrafts,
  eraseProfilesFromDrafts,
  namedInDrafts,
  type NamedInDrafts,
} from './draft-names';
import { deleteRowsAimedAt } from './erasure-aimed-rows';
import { redactAuditAbout, redactAuditPayloads } from './erasure-audit';
import { eraseFightBookFlags, eraseFightBookRows } from './erasure-fightbook';
import { erasePersonRows } from './erasure-person-rows';
import {
  addReach,
  assertPassLeft,
  beyond,
  findReach,
  reachesNothing,
  updateUnlessAnotherHolds,
  verifiedAddress,
  withMergedAway,
  type ErasureReach,
  type FreshReach,
} from './erasure-reach';
import {
  addCounts,
  deletedAccountProfile,
  erasedProfile,
  PERSON_NULLED,
  hashSlug,
  nulls,
  pseudonymFor,
  slugFor,
  type RedactionCounts,
} from './erasure-redaction';
import { redactWorkshopLines } from './erasure-workshop-lines';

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
   *
   * What it reaches is found by the account's claims (`findReach`), so the writes that clear a claim
   * come last: a retry after a failure before them finds the same rows, a linked row whose address is
   * cleared already apart. What goes by a row (its sessions, its audit payloads) goes before the write
   * that loses it: before its address, and before the claims. Race: an import, a claim, an
   * organiser's save or a Fighter merge can land a row or a duplicate while this runs, so it reads
   * again until a read finds nothing new (`assertPassLeft` bounds it). What lands after that read is written after the erasure.
   * A merge that moves the claim to another profile after it is met by the last write.
   */
  async redactSubject(uid: string): Promise<RedactionCounts> {
    const db = this.supabase.service;
    const account = { uid, address: await verifiedAddress(this.supabase, uid) };
    const read: ErasureReach = { globalPersonIds: [], personIds: [] };
    const wrote: ErasureReach = { globalPersonIds: [], personIds: [] };
    // The addresses its people drafts are closed by, and who its drafts name: each pass adds its own.
    const held = new Set(account.address ? [account.address] : []);
    let fresh = await findReach(db, account, read);
    const named = namedInDrafts(fresh.globalPersonIds[0] ?? uid);
    let counts: RedactionCounts = {};
    // Once even for an account that reaches nothing: the flags it is the subject of.
    for (let pass = 1; pass === 1 || !reachesNothing(fresh); pass += 1) {
      assertPassLeft(pass);
      const done = await this.redactReach(uid, fresh, held, named);
      counts = addCounts(counts, done.counts);
      addReach(read, fresh);
      addReach(wrote, done.wrote);
      fresh = await findReach(db, account, read);
    }
    // For a draft saved meanwhile. Before the claims go: a retry finds the confirmed address only.
    counts = addCounts(counts, await closeDraftsHolding(db, held, named));
    counts = addCounts(counts, await eraseFromDrafts(db, named));
    counts = addCounts(counts, await this.deleteOwnedRows(uid));
    // Governance trail: keep the row, scrub the personal values. The Event rows' went with their pass.
    const ofAccount = { uid, scrubAsActor: true, ...wrote, personIds: [] };
    counts = addCounts(counts, await redactAuditPayloads(db, ofAccount));

    const rows = await this.update('persons', 'claimed_by_user_id', uid, {
      ...nulls(PERSON_NULLED),
      claimed_by_user_id: null,
      claim_status: 'unclaimed',
    });
    // Profile: strip the private individual, keep the competitor.
    const profiles = await this.update('global_persons', 'claimed_by_user_id', uid, {
      ...deletedAccountProfile(),
      claimed_by_user_id: null,
    });
    // What landed after the last read, and only these two writes met.
    const late = beyond(wrote, { globalPersonIds: profiles, personIds: rows });
    counts = addCounts(counts, await redactAuditAbout(db, late));
    counts = addCounts(counts, await erasePersonRows(db, late.personIds));
    if (!reachesNothing(late)) counts = addCounts(counts, await eraseFromDrafts(db, named, late));
    addReach(wrote, late);
    return {
      ...counts,
      global_persons: wrote.globalPersonIds.length,
      persons: wrote.personIds.length,
    };
  }

  /**
   * One read's worth of `redactSubject`, the claims apart. A linked row is found by its address, so the
   * address goes last, after what goes by the row: a retry after a failure finds the row again. The HEMA
   * Ratings id goes with it: a draft may know the person by it. Race: an organiser gives a linked row another
   * address between the two writes. The row is no longer the account's, so the last write leaves it: it keeps
   * the new address and the HEMA Ratings id, and has lost what the first cleared. The
   * people drafts that hold an address of the account go first (`held`, `closeDraftsOfAccount`). The name
   * leaves the drafts straight after, for once they are closed nothing leads a retry to an Event only the
   * address led to; and again before the address goes, for a draft saved since. Race: a row another account
   * claims, or that is given another address, after the read still gives its name and its id to the drafts.
   */
  private async redactReach(
    uid: string,
    reach: FreshReach,
    held: Set<string>,
    named: NamedInDrafts,
  ) {
    const db = this.supabase.service;
    const { globalPersonIds, personIds, addresses } = reach;
    const closed = await closeDraftsOfAccount(db, uid, globalPersonIds, held, named);
    const first = await eraseFromDrafts(db, named, { globalPersonIds, personIds });
    const aimed = await deleteRowsAimedAt(db, globalPersonIds);
    const workshopLines = await redactWorkshopLines(db, globalPersonIds);
    // Not in deleteRowsAimedAt: the anonymisation runs that list, and keeps these.
    const fightBook = addCounts(
      await eraseFightBookRows(db, globalPersonIds),
      // Even with no claimed profile: the flags an unlinked account is the subject of.
      await eraseFightBookFlags(db, uid, globalPersonIds),
    );
    const { email, hema_ratings_id, ...cleared } = nulls(PERSON_NULLED);
    const clear = (ids: string[], patch: Record<string, unknown>) =>
      updateUnlessAnotherHolds(db, 'persons', ids, uid, patch, addresses);
    const rows = await clear(personIds, cleared);
    // Device telemetry and frozen team ratings: deleted outright (ERASED_PERSON_ROWS).
    const personRows = await erasePersonRows(db, rows);
    const names = addCounts(first, await eraseFromDrafts(db, named));
    const audit = await redactAuditAbout(db, { globalPersonIds: [], personIds: rows });
    await clear(rows, { email, hema_ratings_id });
    const erased = deletedAccountProfile();
    const profiles = await updateUnlessAnotherHolds(
      db,
      'global_persons',
      globalPersonIds,
      uid,
      erased,
    );
    const own = { ...closed, workshop_instructors: workshopLines, ...personRows, ...audit };
    return {
      counts: addCounts(addCounts(addCounts(own, aimed), fightBook), names),
      wrote: { globalPersonIds: profiles, personIds: rows },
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
      ['schedule_changes', 'user_id'],
    ];
    const counts: RedactionCounts = {};
    for (const [table, column] of OWNED) {
      counts[table] = await this.deleteWhere(table, column, uid);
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
   * The escape hatch: what `redactSubject` does to the profile, those merged into it (ruling 1262),
   * the roster rows linked to them, the Workshop lines, the rows other people aimed at the profile and the audit payloads, plus replacing the
   * name and rotating the slug so the person is no longer identifiable from the public record at
   * all. The account, if one claimed the profile, stays signed in: of its own rows only the photos
   * go (they carry the old name), and its FightBook rows stay (its blocks must hold).
   *
   * Slug rotation deliberately breaks old URLs — that is the point when the
   * problem is a cached search result carrying the name. No old→new mapping is
   * kept: such a table would store the identifying slug forever. A merged-away profile's page is
   * already gone; its slug rotates so that a revert of the merge does not bring the name back.
   */
  async anonymiseGlobalPerson(globalPersonId: string): Promise<AnonymiseResult> {
    const db = this.supabase.service;
    const pseudonym = pseudonymFor(globalPersonId);

    // Capture the outgoing slug BEFORE the update, so the old public URL can
    // answer 410 Gone. Only its hash is kept — the slug embeds the name.
    // Returned rather than stashed on the instance: this is a singleton, and a
    // field would race between concurrent anonymisations.
    const { data: existing, error } = await db
      .from('global_persons')
      .select('slug, claimed_by_user_id')
      .eq('id', globalPersonId)
      .maybeSingle();
    // Her photos are found by this read (ruling 462): a failure stops here, retryable, rather
    // than renaming her and leaving her photos under her name.
    if (error) throw new Error(`anonymise global_persons: ${error.message}`);
    const profile = existing as { slug?: string; claimed_by_user_id?: string | null } | null;
    const previousSlug = profile?.slug ?? null;

    const { counts, globalPersonIds, personIds } = await this.anonymiseProfiles(
      globalPersonId,
      pseudonym,
    );
    counts['persons'] = personIds.length;
    Object.assign(counts, await erasePersonRows(db, personIds));
    counts['workshop_instructors'] = await redactWorkshopLines(db, globalPersonIds, pseudonym);
    Object.assign(counts, await deleteRowsAimedAt(db, globalPersonIds));
    // Her personal-space photos carry the old name (ruling 462). The account link survives the
    // update above, so they are still found by it.
    const account = profile?.claimed_by_user_id;
    if (account)
      counts['event_photos'] = await this.deleteWhere('event_photos', 'uploader_user_id', account);
    // The account stays in use: what it only wrote is about other people (ruling 1268).
    const subject = { uid: account ?? null, scrubAsActor: false, globalPersonIds, personIds };
    Object.assign(counts, await redactAuditPayloads(db, subject));

    return { counts, previousSlugHash: previousSlug ? hashSlug(previousSlug) : null };
  }

  /**
   * The profile and those merged into it, each with its roster rows. Race: a merge into it can land
   * while this runs, so it reads again until nothing is new. First, while the addresses and the names are
   * there to find them by (`held` and `named` keep them), the people drafts that hold one of the addresses
   * are closed, and the name leaves the drafts. Both once more at the end, for what was saved, or linked to
   * a profile, meanwhile.
   */
  private async anonymiseProfiles(globalPersonId: string, pseudonym: string) {
    const db = this.supabase.service;
    let counts: RedactionCounts = {};
    const globalPersonIds: string[] = [];
    const personIds: string[] = [];
    const held = new Set<string>();
    const named = namedInDrafts(globalPersonId);
    let fresh = await withMergedAway(db, [globalPersonId]);
    for (let pass = 1; fresh.length > 0; pass += 1) {
      assertPassLeft(pass);
      counts = addCounts(counts, await closeDraftsOfProfiles(db, fresh, held, named));
      counts = addCounts(counts, await eraseProfilesFromDrafts(db, fresh, named));
      for (const id of fresh) {
        const written = await this.anonymiseProfile(id, pseudonym);
        counts = addCounts(counts, { global_persons: written.profiles.length });
        personIds.push(...written.rows);
      }
      globalPersonIds.push(...fresh);
      const reached = await withMergedAway(db, globalPersonIds);
      fresh = reached.filter((id) => !globalPersonIds.includes(id));
    }
    const reach = { globalPersonIds, personIds };
    counts = addCounts(counts, await closeDraftsHolding(db, held, named));
    counts = addCounts(counts, await eraseFromDrafts(db, named, reach));
    return { counts, ...reach };
  }

  /** One profile and the roster rows linked to it, cleared and renamed. The ids of the rows it wrote. */
  private async anonymiseProfile(id: string, pseudonym: string) {
    const profiles = await this.update('global_persons', 'id', id, {
      ...erasedProfile(),
      display_name: pseudonym,
      given_name: pseudonym,
      family_name: '',
      slug: slugFor(id),
    });
    const rows = await this.update('persons', 'global_person_id', id, {
      ...nulls(PERSON_NULLED),
      given_name: pseudonym,
      family_name: '',
    });
    return { profiles, rows };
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
    // The page is gone either way: the caller answers 404 in place of 410.
    if (error) reportDatabaseFault('the read of erasure_log', error, 'fighters/slug');
    return (data ?? []).length > 0;
  }

  // ── Supabase helpers ────────────────────────────────────────────────────────

  /** The ids of the rows it wrote. */
  private async update(
    table: string,
    column: string,
    value: string,
    patch: Record<string, unknown>,
  ): Promise<string[]> {
    const { data, error } = await this.supabase.service
      .from(table)
      .update(patch)
      .eq(column, value)
      .select('id');
    if (error) throw new Error(`redact ${table}: ${error.message}`);
    return ((data ?? []) as { id: string }[]).map((row) => row.id);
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
}
