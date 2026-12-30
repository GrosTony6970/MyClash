/**
 * subject-export.tables.ts — the table census behind the GDPR subject export.
 *
 * Art. 15 (right of access) and Art. 20 (portability) are only satisfiable if we
 * can say, table by table, what we hold about a person. 70+ tables carry a
 * user-identifying column, so a hand-maintained list rots on the next migration
 * and the export silently starts under-reporting — a compliance failure that
 * looks exactly like a complete export.
 *
 * `subject-export.coverage.test.ts` scans every migration for user-identifying
 * columns and fails CI until each table appears in exactly one of the two sets
 * below. Same anti-rot contract as ARCHIVE_COLLECTED_TABLES / _EXCLUDED_TABLES
 * in ../exports/archive.service.ts: nobody updates a list they are not forced to.
 *
 * MAINTENANCE: a new table with a user_id / person_id / global_person_id column
 * fails the guard until you bucket it here. Buckets are a judgement about the
 * DATA SUBJECT, not about convenience — if a row describes a person, it belongs
 * in the export even when that is inconvenient.
 */

// The `reach` vocabulary this map is written in — and the trap that makes it
// necessary — lives in ./subject-export.reach.ts. Re-exported so the many
// existing importers of this module keep working unchanged.
export type { SubjectReach, SubjectReachSpec, SubjectTableSpec } from './subject-export.reach';
import type { SubjectTableSpec } from './subject-export.reach';
import { FIGHTBOOK_SUBJECT_TABLES } from './subject-export.fightbook';

/**
 * Inbound social edges — who follows the subject — are deliberately NOT a reach.
 *
 * `follows.followed_person_id` and `directory_follows.followed_global_person_id`
 * identify OTHER people. Disclosing them under the subject's access request
 * would hand over third-party personal data, which Art. 15(4) explicitly guards
 * against. The subject's own outbound follows are exported in full.
 */
export const SUBJECT_EXPORT_TABLES: Readonly<Record<string, SubjectTableSpec>> = {
  // ── Identity & profile ──────────────────────────────────────────────────────
  // `global_persons`, NOT `fighters`: migration 0023 renamed the table. The old
  // name sat here querying a relation that has not existed since — PostgREST
  // errors, `fetchDirect` throws, and the whole bundle 500s. So the subject's own
  // identity row was both unexportable AND taking every other file down with it.
  // Pinned by subject-export.schema.test.ts, which now replays table renames.
  global_persons: {
    reaches: [{ column: 'claimed_by_user_id', reach: 'uid' }],
    file: 'profile.json',
  },
  referee_profiles: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'profile.json',
  },
  fighter_manual_medals: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'profile.json',
  },
  fighter_clubs: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'profile.json',
  },
  fighter_weapons: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'profile.json',
  },
  // The Event rows themselves, by the reach (ruling 1276): those the account claims, and an unclaimed
  // one linked to her profile that carries her confirmed address (`findReach`).
  persons: { reaches: [{ column: 'id', reach: 'person' }], file: 'events.csv' },
  guest_sessions: {
    reaches: [{ column: 'person_id', reach: 'person' }],
    file: 'account.json',
    note: 'Holds ip_first_seen + user_agent — device telemetry, deleted outright on erasure.',
  },
  legal_acceptances: {
    // What the subject agreed to and when. Exported because Art. 15 covers the
    // consent record as much as anything else — and because a subject asking
    // "what did I sign up to" deserves the same answer we would give a court.
    //
    // Only the `user_id` reach is declared. The guest branch is reachable
    // through `guest_session_id`, but a guest has no account to request an
    // export from; those rows leave with the session row itself (ON DELETE
    // CASCADE, and the retention worker sweeps expired guest sessions).
    reaches: [{ column: 'user_id', reach: 'uid' }],
    file: 'account.json',
  },

  // ── Roles & memberships ─────────────────────────────────────────────────────
  organization_members: { reaches: [{ column: 'user_id', reach: 'uid' }], file: 'account.json' },
  platform_roles: { reaches: [{ column: 'user_id', reach: 'uid' }], file: 'account.json' },
  league_user_roles: { reaches: [{ column: 'user_id', reach: 'uid' }], file: 'account.json' },

  // ── Competition participation ───────────────────────────────────────────────
  registrations: {
    reaches: [{ column: 'person_id', reach: 'person' }],
    file: 'events.csv',
  },
  // A seat or a reserve place on a team of a team Tournament (0281).
  team_slots: { reaches: [{ column: 'person_id', reach: 'person' }], file: 'events.csv' },
  // The rating of the day a Person was named on a team (0304).
  team_member_ratings: { reaches: [{ column: 'person_id', reach: 'person' }], file: 'events.csv' },
  team_rule_exceptions: {
    reaches: [{ column: 'accepted_by_user_id', reach: 'uid' }],
    file: 'events.csv',
    note: 'who ACCEPTED a team as it is; the team is not the subject',
  },
  event_gear_checks: {
    // A judgement recorded about the subject's own equipment, including a
    // free-text reason someone else wrote about them. Art. 15 covers opinions
    // held about a person, not only facts, so a "conditional - gorget too
    // loose" note is exactly the kind of record they are entitled to see.
    reaches: [{ column: 'person_id', reach: 'person' }],
    file: 'events.csv',
  },
  event_passes: {
    // When the subject was issued their event pass, by which path, and when it
    // was last scanned. Same class of record as event_arrivals below — a
    // timestamped trace of the subject being at a place — so it goes the same
    // way, and for the same reason it is EXCLUDED from the event archive.
    //
    // The row's `token_hash` rides along in the export because the exporter
    // selects `*`. That is deliberate and harmless: it is a sha256 of 256 bits
    // of entropy, so it is not the credential and cannot be presented anywhere,
    // and it is the subject's own pass in any case. The RAW token is never
    // stored (migration 0176) and therefore cannot leak here.
    reaches: [{ column: 'person_id', reach: 'person' }],
    file: 'events.csv',
  },
  event_arrivals: {
    // That the subject was physically at a named venue on a named day, at a
    // recorded time. Location-and-time data about an identified person is
    // squarely Art. 15 material. Exported even though the event ARCHIVE
    // excludes it — archive asks "is this part of the event record", this asks
    // "do we hold data about this person".
    reaches: [{ column: 'person_id', reach: 'person' }],
    file: 'events.csv',
  },
  event_feedback: {
    // The subject's own opinion of an event, with their rating and comment.
    // Unambiguously personal data about them, so Art. 15 obliges disclosure TO
    // THEM — and it costs nothing, because the anonymity this table promises is
    // anonymity from the ORGANISER, never from the author. A subject export
    // returning only their own rows cannot breach it.
    reaches: [{ column: 'respondent_person_id', reach: 'person' }],
    file: 'events.csv',
  },
  event_photos: {
    // The photos the subject sent from their personal space (Goal 11): their own contribution,
    // under their name. The rows only; the images stay in the photo bucket and are deleted 30
    // days after the Event. A photo sent from the QR page names nobody (its `device_id` is a
    // random cookie id), so it is not reached.
    reaches: [{ column: 'uploader_user_id', reach: 'uid' }],
    file: 'photos.csv',
  },
  swiss_entrants: {
    // The Swiss phase roster. Personal data: it records that this person was
    // entered into this phase and, via `withdrawn_at_round`, that they pulled
    // out and when.
    reaches: [{ column: 'registration_id', reach: 'registration' }],
    file: 'events.csv',
  },
  matches: {
    reaches: [
      { column: 'scorekeeper_user_id', reach: 'uid' },
      { column: 'locked_by_user_id', reach: 'uid' },
    ],
    file: 'matches.csv',
    note: 'Matches the subject FOUGHT are reached via registrations → red/blue_registration_id, or via any team_slots row naming them → red/blue_team_id (a team Match, whole), and the ones they REFEREED via their referee_assignments, not by these columns.',
  },
  match_events: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'exchanges.csv',
    note: 'by_user_id is who ENTERED the exchange; exchanges in the subject’s own matches are reached via matches.',
  },
  match_penalties: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'penalties.csv',
    note: 'by_user_id is the ISSUER; penalties RECEIVED by the subject are reached via matches.',
  },
  match_protests: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'protests.csv',
    note: 'by_user_id is who RECORDED the protest; protests made in the subject’s own matches are reached via matches.',
  },
  match_score_corrections: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'exchanges.csv',
    note: 'by_user_id is who RECORDED the correction; the corrections of the subject’s own matches are reached via matches.',
  },
  match_lineups: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'exchanges.csv',
    note: 'by_user_id is who RECORDED the change; the line-ups of the subject’s own matches are reached via matches.',
  },
  match_orders: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'exchanges.csv',
    note: 'by_user_id is who RECORDED the orders; the declared orders of the subject’s own matches are reached via matches.',
  },
  armoury_calls: {
    reaches: [{ column: 'started_by_user_id', reach: 'uid' }],
    file: 'exchanges.csv',
    note: 'started_by_user_id is who STARTED the Armoury call; the weapons of the subject’s own matches are reached via matches.',
  },
  armoury_rolls: {
    reaches: [{ column: 'by_user_id', reach: 'uid' }],
    file: 'exchanges.csv',
    note: 'by_user_id is who PRESSED the roll; the rolls of the subject’s own matches are reached via matches.',
  },
  match_forfeits: {
    reaches: [
      { column: 'by_user_id', reach: 'uid' },
      { column: 'voided_by_user_id', reach: 'uid' },
    ],
    file: 'matches.csv',
    note: 'Forfeits BY the subject as a competitor are reached via matches.',
  },

  // ── Refereeing & staffing ───────────────────────────────────────────────────
  // No `user_id` reach on the three referee tables: migration 0063 collapsed
  // their dual identity down to person_id and DROPPED the column. Reading it
  // 400s in PostgREST, which `fetchDirect` turns into a 500 for the whole
  // bundle — the subject loses everything, not just their referee rows. The
  // subject is reached by their GLOBAL person: 0062/0063 made `person_id` a
  // global_persons.id on every referee table (resolved through
  // global_persons.claimed_by_user_id). Reaching it as `person` (an event
  // persons.id) found no row at all. Pinned by subject-export.schema.test.ts
  // (the columns exist) and subject-export.reach-fk.test.ts (the id space).
  referee_assignments: {
    reaches: [{ column: 'person_id', reach: 'global_person' }],
    file: 'referee-assignments.csv',
  },
  referee_qualifications: {
    reaches: [
      { column: 'global_person_id', reach: 'global_person' },
      { column: 'person_id', reach: 'global_person' },
    ],
    file: 'referee-assignments.csv',
  },
  referee_compensation_payments: {
    // person_id since migration 0163 (it was the auth uid before), so this
    // reaches the subject as a global person like the rest of referee-land.
    reaches: [{ column: 'person_id', reach: 'global_person' }],
    file: 'referee-assignments.csv',
  },
  event_referees: {
    reaches: [{ column: 'person_id', reach: 'global_person' }],
    file: 'referee-assignments.csv',
  },
  event_referee_days: {
    reaches: [{ column: 'person_id', reach: 'global_person' }],
    file: 'referee-assignments.csv',
  },
  event_referee_tournaments: {
    reaches: [{ column: 'person_id', reach: 'global_person' }],
    file: 'referee-assignments.csv',
  },

  // ── Workshops ───────────────────────────────────────────────────────────────
  workshop_enrollments: {
    reaches: [
      // NOT a uid. See the trap in the SubjectReach docblock.
      { column: 'user_id', reach: 'person' },
      { column: 'global_person_id', reach: 'global_person' },
    ],
    file: 'workshops.csv',
  },
  workshop_feedback: {
    reaches: [{ column: 'rater_person_id', reach: 'person' }],
    file: 'workshops.csv',
  },
  event_instructors: {
    // A global_persons.id (0099), like every referee table's person_id.
    reaches: [{ column: 'person_id', reach: 'global_person' }],
    file: 'workshops.csv',
  },
  workshop_instructors: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'workshops.csv',
  },

  // ── League standing ─────────────────────────────────────────────────────────
  // Both columns are global_persons.id. Renamed from `fighter_id` in 0185 so the
  // name matches the concept — see docs/decisions/ADR-013.
  league_rankings: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'leagues.csv',
  },
  league_tournament_results: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'leagues.csv',
  },

  // ── Social graph (outbound only — see the note above) ───────────────────────
  follows: { reaches: [{ column: 'follower_user_id', reach: 'uid' }], file: 'follows.csv' },
  directory_follows: {
    reaches: [{ column: 'follower_user_id', reach: 'uid' }],
    file: 'follows.csv',
  },
  organization_follows: {
    reaches: [{ column: 'follower_user_id', reach: 'uid' }],
    file: 'follows.csv',
  },
  directory_groups: { reaches: [{ column: 'owner_user_id', reach: 'uid' }], file: 'follows.csv' },
  directory_group_members: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'follows.csv',
  },

  // ── FightBook ───────────────────────────────────────────────────────────────
  ...FIGHTBOOK_SUBJECT_TABLES,

  // ── Notifications ───────────────────────────────────────────────────────────
  notification_preferences: {
    reaches: [{ column: 'user_id', reach: 'uid' }],
    file: 'notifications.csv',
  },
  push_subscriptions: {
    reaches: [{ column: 'user_id', reach: 'uid' }],
    file: 'notifications.csv',
  },
  event_broadcast_recipients: {
    reaches: [
      { column: 'user_id', reach: 'uid' },
      { column: 'person_id', reach: 'person' },
    ],
    file: 'notifications.csv',
  },

  // ── The subject's own requests ──────────────────────────────────────────────
  global_person_claim_requests: {
    reaches: [
      { column: 'user_id', reach: 'uid' },
      { column: 'global_person_id', reach: 'global_person' },
    ],
    file: 'requests.csv',
  },
  person_email_change_requests: {
    reaches: [{ column: 'user_id', reach: 'uid' }],
    file: 'requests.csv',
  },
  league_membership_requests: {
    reaches: [{ column: 'requested_by_user_id', reach: 'uid' }],
    file: 'requests.csv',
  },
  club_review_requests: {
    reaches: [{ column: 'requester_user_id', reach: 'uid' }],
    file: 'requests.csv',
  },
  exchange_edit_requests: {
    reaches: [{ column: 'requested_by_user_id', reach: 'uid' }],
    file: 'requests.csv',
  },

  // ── AI features the subject used ────────────────────────────────────────────
  fighter_ai_settings: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'ai.csv',
  },
  fighter_ai_usage_log: {
    reaches: [{ column: 'global_person_id', reach: 'global_person' }],
    file: 'ai.csv',
  },
  platform_ai_usage_log: { reaches: [{ column: 'actor_user_id', reach: 'uid' }], file: 'ai.csv' },
  organizer_chat_conversations: {
    reaches: [{ column: 'created_by_user_id', reach: 'uid' }],
    file: 'ai.csv',
  },
  organizer_ai_assistant_drafts: {
    reaches: [{ column: 'actor_user_id', reach: 'uid' }],
    file: 'ai.csv',
    note: 'A people draft without its people (scrubExported). The subject’s own entry in an open one is in events.csv, by address.',
  },
  ai_generated_content: {
    reaches: [{ column: 'generated_by_user_id', reach: 'uid' }],
    file: 'ai.csv',
  },
  tournament_query_history: { reaches: [{ column: 'user_id', reach: 'uid' }], file: 'ai.csv' },

  // ── Governance ──────────────────────────────────────────────────────────────
  audit_log: {
    reaches: [{ column: 'actor_user_id', reach: 'uid' }],
    file: 'audit.csv',
    note: 'Actions the subject took. Covers their authorship of the org assets excluded below.',
  },
};

/** What is recorded on the subject's own matches, by table, and the file each lands in. */
export const FILE_OF_MATCH_TABLE: Readonly<Record<string, string>> = {
  match_events: 'exchanges.csv',
  match_penalties: 'penalties.csv',
  match_protests: 'protests.csv',
  match_score_corrections: 'exchanges.csv',
  match_lineups: 'exchanges.csv',
  match_orders: 'exchanges.csv',
  match_forfeits: 'matches.csv',
};

// The excluded set and its reasons live in ./subject-export.excluded.ts; re-exported here so
// the importers of this module keep working unchanged.
export { SUBJECT_EXPORT_EXCLUDED_TABLES } from './subject-export.excluded';

export const SUBJECT_EXPORT_COLLECTED_TABLES = new Set<string>(Object.keys(SUBJECT_EXPORT_TABLES));
