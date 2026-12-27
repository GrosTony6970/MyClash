/**
 * erasure-redaction.ts — the pure rules behind GDPR erasure.
 *
 * Split from erasure.service.ts so the decisions about WHAT counts as personal
 * data are readable and testable without a Supabase mock. The service owns the
 * sequencing; this file owns the policy.
 */

import { removedProfileName } from '@myclash/types/removed-profile';
import { createHash } from 'node:crypto';

/**
 * Profile fields nulled on `global_persons`.
 *
 * Names and `slug` are absent ON PURPOSE: published competition results are a
 * public record (GDPR Art. 17(3)), so the competitor survives the person.
 * `email` is here (ruling 106): kept, it let a claim mail the erased person and
 * a later sign-up with that address link the erased profile again.
 * Every column of `VISIBILITY_FIELDS` is here: what a Fighter may hide from the public profile
 * describes the person. The public route hides an erased profile whole (`account_deleted_at`), but
 * the super-admin list, the Event rosters and the exports read the columns.
 */
export const GLOBAL_PERSON_NULLED = [
  'email',
  'photo_url',
  'bio',
  // The short text of the big screen: the Fighter's own words (ruling 1825).
  'presentation_text',
  'alias',
  'website_url',
  'instagram_url',
  'youtube_url',
  'date_of_birth',
  'gender_category',
  'practicing_since_year',
  'country_code',
  'hema_ratings_id',
] as const;

/**
 * Fields nulled on every Workshop line of the person (`workshop_instructors`): what a Workshop
 * says about them over their profile (rulings 556, 560). The club line goes too: unlike the
 * profile's club, a link to a club, it is free text about the person. `display_name` stays on an
 * account's deletion, as the profile's name does; an anonymisation replaces it with the
 * pseudonym, as it does the profile's (ruling 578).
 */
export const WORKSHOP_INSTRUCTOR_NULLED = ['bio', 'affiliation', 'photo_url'] as const;

/**
 * Fields nulled on the event-scoped `persons` rows an erasure reaches: an account deletion, the rows
 * the account has claimed and those linked to its profile, unclaimed, that carry its verified address
 * (ruling 1269); an anonymisation, the rows linked to the profile. Names stay on a
 * deletion; an anonymisation replaces them. The HEMA Ratings id goes (ruling 1260): it stays on the
 * row of a live account (ruling 35), and names an erased person on another public site.
 */
export const PERSON_NULLED = [
  'email',
  'notes',
  // An organiser's words about the person, for the big screen of their Event (ruling 1825).
  'presentation_text',
  'date_of_birth',
  'gender_category',
  'hema_ratings_id',
] as const;

/**
 * Payload keys scrubbed from `audit_log.payload_json`, at any depth.
 *
 * Names are NOT here: retaining them on published results while stripping them
 * from an internal governance record would be incoherent. This list mirrors the
 * field set erasure nulls everywhere else (`erasure.audit.test.ts` holds it to the three lists above):
 * a fighter merge writes both whole profiles into its payload.
 *
 * MAINTENANCE: when a new audit writer puts a personal field in a payload, add
 * its key here. ../entity-label/audit-payload-refs.ts carries the matching
 * census for id references.
 */
export const AUDIT_PII_KEYS = new Set([
  'email',
  'alias',
  'country_code',
  'hema_ratings_id',
  'old_email',
  'new_email',
  'contact_email',
  'date_of_birth',
  'dob',
  'gender_category',
  'practicing_since_year',
  'notes',
  'bio',
  'presentation_text',
  'phone',
  'phone_number',
  'photo_url',
  'avatar_url',
  'website_url',
  'instagram_url',
  'youtube_url',
  'affiliation',
  'ip',
  'ip_first_seen',
  'user_agent',
]);

export const REDACTED = '[redacted]';

/** Bounds the recursive payload scrub against a pathological blob. */
const MAX_DEPTH = 8;

export type RedactionCounts = Record<string, number>;

/** Two receipts' counts, table by table. */
export function addCounts(a: RedactionCounts, b: RedactionCounts): RedactionCounts {
  const sum = { ...a };
  for (const [table, n] of Object.entries(b)) sum[table] = (sum[table] ?? 0) + n;
  return sum;
}

export function nulls(keys: readonly string[]): Record<string, null> {
  return Object.fromEntries(keys.map((key) => [key, null]));
}

/** What both erasures write on a profile. */
export const erasedProfile = () => ({
  ...nulls(GLOBAL_PERSON_NULLED),
  account_deleted_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
});

/** Slice 3 shows "Sparred N times" for fighters with FightBook on: not for an erased one. */
export const deletedAccountProfile = () => ({ ...erasedProfile(), fightbook_enabled: false });

/**
 * Stable, role-agnostic label for an anonymised profile.
 *
 * `global_persons` covers referees, instructors and workshop participants as
 * well as fighters, so "Fighter #…" would be wrong for most of them. Every
 * surface prints it as it is stored, in every language (ruling 1086).
 */
export function pseudonymFor(globalPersonId: string): string {
  return removedProfileName(shortCode(globalPersonId));
}

export function slugFor(globalPersonId: string): string {
  return `removed-profile-${shortCode(globalPersonId)}`;
}

/** Derived from the row id, so rotation cannot collide with a live slug. */
function shortCode(globalPersonId: string): string {
  return createHash('sha256').update(globalPersonId).digest('hex').slice(0, 8);
}

/** Full-length digest: this one must not be brute-forceable back to a name. */
export function hashSlug(slug: string): string {
  return createHash('sha256').update(slug).digest('hex');
}

/**
 * Payload shapes known to embed a person reference, from the census in
 * ../entity-label/audit-payload-refs.ts. Anything outside this set is still
 * caught when the row matches by actor or entity.
 */
export function containmentProbes(
  uid: string | null,
  globalPersonIds: string[],
  personIds: string[],
): Record<string, unknown>[] {
  const probes: Record<string, unknown>[] = uid
    ? [{ claimed_by_user_id: uid }, { user_id: uid }]
    : [];
  for (const id of globalPersonIds) {
    probes.push(
      { global_person_id: id },
      // Retained deliberately: audit payloads written before migration 0185 carry
      // `fighter_id` for what is now `global_person_id`. Dropping this probe would
      // silently miss historical rows during an erasure.
      { fighter_id: id },
      { source: { id } },
      { target: { id } },
    );
  }
  for (const id of personIds) probes.push({ person_id: id });
  return probes;
}

/** Replace PII-keyed values at any depth, preserving the payload's shape. */
export function scrubPii(node: unknown, depth: number): unknown {
  if (depth > MAX_DEPTH) return node;
  if (Array.isArray(node)) return node.map((child) => scrubPii(child, depth + 1));
  if (node !== null && typeof node === 'object') {
    return Object.fromEntries(
      Object.entries(node as Record<string, unknown>).map(([key, value]) => [
        key,
        AUDIT_PII_KEYS.has(key.toLowerCase()) && value !== null && value !== undefined
          ? REDACTED
          : scrubPii(value, depth + 1),
      ]),
    );
  }
  return node;
}
