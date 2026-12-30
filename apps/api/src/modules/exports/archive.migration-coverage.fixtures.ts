/**
 * The two allow-lists of `archive.migration-coverage.test.ts`, and the reason of each entry. Split out
 * when the test reached the 400-line cap. Imported by that test and nothing else.
 */

/**
 * JSON columns on archived tables that carry NO ids.
 *
 * Every entry was read off what writes it, not assumed:
 *   matches.rounds_json            — ClosedRound[] (round, scores, winner
 *                                    COLOUR, end reason). No ids by design.
 *   tournaments.ruleset_config     — the @myclash/rulesets config. Its schema
 *                                    declares no id field at all; a custom
 *                                    ruleset is referenced by code + version.
 *   tournaments.scoring_config_json — TournamentScoringConfig (afterblow mode,
 *                                    buttons, display).
 *   tournaments.lock_config_json   — TournamentLockConfig (four booleans and a
 *                                    delay).
 *   referee_assignments.conflicts_jsonb
 *                                  — the Discouraged reasons an organiser
 *                                    confirmed over (ADR-016), stored as
 *                                    `{ code, label }[]`: a reason code and the
 *                                    DATA NAME it was against (a Pool name, a
 *                                    round code, a Workshop title). No ids by
 *                                    design — `toStoredReasons` in
 *                                    @myclash/rulesets/scheduling/referee-checker
 *                                    is its one writer's shape, and its test pins
 *                                    that no id goes in.
 */
export const JSON_COLUMNS_WITHOUT_IDS = new Set<string>([
  'matches.rounds_json',
  // A bout's copy of its Tournament's rules (0229): the same two settings, copied.
  'match_rules.ruleset_config',
  'match_rules.scoring_config_json',
  'tournaments.ruleset_config',
  'tournaments.scoring_config_json',
  'tournaments.lock_config_json',
  // The organiser's changes of the forfeit rules (0236): numbers, booleans and words, no id.
  'tournaments.forfeit_rules',
  // A team Tournament's team rules (0304): whitelisted kinds with numbers, no id.
  'tournaments.team_rules',
  // A team Tournament's Armoury (0324): weapon names and counts, no id.
  'tournaments.armoury',
  // The pool rounds, the cuts and the ranking card (0313): numbers and words, no id.
  'tournaments.format_json',
  'referee_assignments.conflicts_jsonb',
]);

/**
 * `*_id` columns on archived tables that `remapRow` deliberately leaves alone.
 *
 * Three reasons, and each entry has exactly one:
 *   - AUTH / STAFF actors. `auth.users` is not part of an archive, and an
 *     account outlives the Event: who did a thing survives as a plain reference.
 *     A PIN tablet (`event_staff_accounts`, excluded) dies with its Event, so a
 *     column with a key to one is emptied on restore (`set`, ruling 1274) and is
 *     not here. The three left name a tablet with no key (`match_forfeits` and
 *     the lock of `matches`): the copy keeps the id, no key refuses it, and it
 *     names a tablet of the source Event or none. Restoring a copy does not
 *     re-issue staff.
 *   - ORG-LEVEL catalogues. Rulesets, venues, compensation plans and clubs live
 *     beside the event, not inside it — they resolve on a same-org restore, and
 *     `remapRow` nulls the cross-org ones per table.
 *   - EXTERNAL identifiers. `hema_ratings_id` names a row in someone else's
 *     database.
 *
 * `events.organization_id` is here for a fourth reason: the restore sets it
 * from `targetOrganizationId` on the event row itself, not through the FK sweep.
 */
export const FK_COLUMNS_NOT_REMAPPED = new Set<string>([
  // auth users / staff accounts
  'events.created_by_user_id',
  'match_events.by_user_id',
  'match_forfeits.by_user_id',
  'match_forfeits.staff_account_id',
  'match_forfeits.voided_by_user_id',
  'match_forfeits.voided_by_staff_account_id',
  'match_penalties.by_user_id',
  'match_protests.by_user_id',
  'match_score_corrections.by_user_id',
  'match_lineups.by_user_id',
  'match_orders.by_user_id',
  'armoury_calls.started_by_user_id',
  'armoury_rolls.by_user_id',
  'matches.locked_by_user_id',
  'matches.locked_by_staff_account_id',
  'matches.scorekeeper_user_id',
  'persons.created_by_user_id',
  'tournament_penalty_reviews.reviewed_by_user_id',
  'workshop_enrollments.user_id',
  // org-level catalogues, shared across events
  'events.organization_id',
  'events.penalty_ruleset_id',
  'tournaments.penalty_ruleset_id',
  // A bout's copy pins its card rules as its Tournament does (0229); a restore
  // drops a pin the target organisation may not keep (archive-pins.ts).
  'match_rules.penalty_ruleset_id',
  'persons.club_id',
  'referee_compensation_event_settings.plan_id',
  // external identifier
  'persons.hema_ratings_id',
  // NOT NULL, and the whole row is dropped on a cross-org restore (crossOrg: 'drop') precisely
  // because this cannot be resolved there. On a same-org restore the venue exists and the
  // reference is already correct, so there is nothing to remap in either case.
  'event_venues.venue_id',
]);
