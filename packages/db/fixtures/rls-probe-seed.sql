-- rls-probe-seed.sql — the rows `scripts/db-rls-probe.mjs` reads as an anonymous visitor.
--
-- The probe runs it as the migrating role (so RLS does not apply to the inserts) inside one
-- transaction it always rolls back: nothing here survives the probe, and a collision fails it
-- loudly rather than being skipped.
--
-- Why these rows. A policy runs per row: an empty table never evaluates its policy, and a loop
-- hides. Each row below makes a policy take a branch that once looped or leaked:
--   - ONE platform role. Most read policies start with `is_super_admin()`, which read
--     `platform_roles`, whose policy called back into it: with this row, every anonymous read
--     errored ("stack depth limit exceeded"), public Events included (fixed by 0201). A probe
--     without it said public reads worked.
--   - a club member, a draft Event and its bout, a private League and a club's private penalty
--     ruleset: each is hidden from anon, and deciding so reads a guarded table.
--   - a draft Tournament under the PUBLISHED Event, with a phase, a bout and a registration: the
--     Event's status alone let anon read that Tournament's row until 0203. And a published
--     Tournament under the draft Event: a public row needs BOTH statuses.
--   - a published and a draft team Tournament under the published Event, each with a team and a
--     slot (0281): the draft one's team and slot are hidden. They catch a rule that does not go
--     through the Tournament at all (`using (true …)`). They cannot catch a rule that skips the
--     Tournament's status: the `tournaments` read rule hides the draft row from its subquery
--     anyway, so the status clauses of the team rules are defence in depth.
--   - a bout of each of those two, with a line-up of its team (0296): the draft one's is hidden.
--   - a referee assigned to a piste of the published Event and to a Pool and a bout of its published
--     Tournament (public), to a piste of the draft Event, and to a Pool and a bout of the draft
--     Tournament (hidden): the Event's status alone let anon read those last two until 0204.

-- One account with an address, one without and one with an empty one: `account_emails` (0217)
-- answers the first only. And a bystander with an address that the probe does not ask for: a
-- function that answered every account would hand it out too.
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-4111-8111-111111111111', 'rls-probe-admin@example.test'),
  ('22222222-2222-4222-8222-222222222222', NULL),
  ('44444444-4444-4444-8444-444444444444', 'rls-probe-bystander@example.test'),
  ('55555555-5555-4555-8555-555555555555', '');
INSERT INTO organizations (id, slug, name) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'rls-probe-club', 'RLS Probe Club');
INSERT INTO organization_members (organization_id, user_id, role) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'admin');
INSERT INTO platform_roles (user_id, role) VALUES
  ('22222222-2222-4222-8222-222222222222', 'super_admin');
INSERT INTO events (id, organization_id, slug, name, start_date, end_date, status, event_kind) VALUES
  ('eeeeeeee-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-000000000001', 'rls-probe-open',
   'Open', '2026-10-01', '2026-10-01', 'published', 'standard'),
  ('eeeeeeee-0000-4000-8000-00000000000b', 'aaaaaaaa-0000-4000-8000-000000000001', 'rls-probe-draft',
   'Draft', '2026-10-01', '2026-10-01', 'draft', 'standard');
INSERT INTO tournaments (id, event_id, slug, name, status) VALUES
  ('77777777-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a', 'ls', 'LS', 'published'),
  ('77777777-0000-4000-8000-00000000000b', 'eeeeeeee-0000-4000-8000-00000000000b', 'ls', 'LS', 'draft'),
  ('77777777-0000-4000-8000-00000000000c', 'eeeeeeee-0000-4000-8000-00000000000a', 'ls-draft', 'LS draft',
   'draft'),
  ('77777777-0000-4000-8000-00000000000d', 'eeeeeeee-0000-4000-8000-00000000000b', 'ls-pub', 'LS pub',
   'published');
INSERT INTO phases (id, tournament_id, type) VALUES
  ('99999999-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a', 'pool'),
  ('99999999-0000-4000-8000-00000000000b', '77777777-0000-4000-8000-00000000000b', 'pool'),
  ('99999999-0000-4000-8000-00000000000c', '77777777-0000-4000-8000-00000000000c', 'pool');
-- A copy of the rules of each of three Tournaments (0229): read with its Tournament, so the
-- published one's is visible, the draft Event's and the draft Tournament's are hidden. Before the
-- bouts: every bout holds a copy of its own Tournament's rules (0232).
INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest) VALUES
  ('ad000000-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a', 'TF_v1', '1.1.0', '{}', '{}',
   'rls-probe-a'),
  ('ad000000-0000-4000-8000-00000000000b', '77777777-0000-4000-8000-00000000000b', 'TF_v1', '1.1.0', '{}', '{}',
   'rls-probe-b'),
  ('ad000000-0000-4000-8000-00000000000c', '77777777-0000-4000-8000-00000000000c', 'TF_v1', '1.1.0', '{}', '{}',
   'rls-probe-c');
INSERT INTO matches (id, phase_id, match_rules_id) VALUES
  ('dddddddd-0000-4000-8000-00000000000a', '99999999-0000-4000-8000-00000000000a',
   'ad000000-0000-4000-8000-00000000000a'),
  ('dddddddd-0000-4000-8000-00000000000b', '99999999-0000-4000-8000-00000000000b',
   'ad000000-0000-4000-8000-00000000000b'),
  ('dddddddd-0000-4000-8000-00000000000c', '99999999-0000-4000-8000-00000000000c',
   'ad000000-0000-4000-8000-00000000000c');
INSERT INTO persons (id, event_id, given_name, family_name) VALUES
  ('bbbbbbbb-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a', 'Probe', 'Fighter');
INSERT INTO registrations (id, tournament_id, person_id) VALUES
  ('cccccccc-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'bbbbbbbb-0000-4000-8000-00000000000a'),
  ('cccccccc-0000-4000-8000-00000000000c', '77777777-0000-4000-8000-00000000000c',
   'bbbbbbbb-0000-4000-8000-00000000000a');
-- A note that the Fighter entered the published bout (0311): with RLS off, anon would see it.
INSERT INTO bout_name_arrivals (id, event_id, match_id, registration_id) VALUES
  ('a4400000-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a',
   'dddddddd-0000-4000-8000-00000000000a', 'cccccccc-0000-4000-8000-00000000000a');
-- A referee duty a check left empty (0312): with RLS off, anon would see it.
INSERT INTO referee_duty_changes (id, event_id, leaving_person_id, outcome, cause, unit_name,
                                  first_row_id, was_locked) VALUES
  ('dc400000-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a',
   '11111111-1111-4111-8111-111111111111', 'empty', 'fights-then', 'Probe unit',
   '4a000000-0000-4000-8000-0000000000ff', true);
-- A change of the published Event's plan (0357): with RLS off, anon would see it.
INSERT INTO schedule_changes (id, event_id, user_id, kind) VALUES
  ('5c400000-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a',
   '11111111-1111-4111-8111-111111111111', 'move');
-- An answer about level Fighters of the published Tournament (0359): with RLS off, anon would see it.
INSERT INTO level_picks (id, tournament_id, kind, groups) VALUES
  ('1e7e0000-0000-4000-8000-00000000000a', (SELECT tournament_id FROM registrations
   WHERE id = 'cccccccc-0000-4000-8000-00000000000a'), 'places', '[]'::jsonb);
-- What is recorded on the published bout: an Exchange, a Match event, a card and a forfeit. Only
-- the API writes them (0238), and the probe tries each write as the club's admin. The forfeit is
-- VOIDED, so the one-active-forfeit index stays free for the forfeit checks. A second Fighter is
-- its winner.
INSERT INTO persons (id, event_id, given_name, family_name) VALUES
  ('b0f00000-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a', 'Probe', 'Opponent');
INSERT INTO registrations (id, tournament_id, person_id) VALUES
  ('c0f00000-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'b0f00000-0000-4000-8000-00000000000a');
INSERT INTO exchanges (id, client_uuid, match_id, sequence, type, occurred_at) VALUES
  ('ec000000-0000-4000-8000-00000000000a', 'ec000000-0000-4000-8000-0000000000c1',
   'dddddddd-0000-4000-8000-00000000000a', 1, 'clean', '2026-10-01 10:00:00+00');
INSERT INTO match_events (id, match_id, sequence, type) VALUES
  ('e7000000-0000-4000-8000-00000000000a', 'dddddddd-0000-4000-8000-00000000000a', 1, 'start');
INSERT INTO match_penalties
  (id, client_uuid, match_id, tournament_id, registration_id, sequence, card, occurred_at) VALUES
  ('ca000000-0000-4000-8000-00000000000a', 'ca000000-0000-4000-8000-0000000000c1',
   'dddddddd-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'cccccccc-0000-4000-8000-00000000000a', 1, 'yellow', '2026-10-01 10:00:00+00');
-- A protest on the same bout, read as its card is (0276).
INSERT INTO match_protests
  (id, client_uuid, match_id, tournament_id, registration_id, sequence, occurred_at) VALUES
  ('b7000000-0000-4000-8000-00000000000a', 'b7000000-0000-4000-8000-0000000000c1',
   'dddddddd-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'cccccccc-0000-4000-8000-00000000000a', 2, '2026-10-01 10:00:30+00');
-- A score correction on the same bout, read as its card is (0376).
INSERT INTO match_score_corrections
  (id, client_uuid, match_id, tournament_id, registration_id, points, sequence, occurred_at) VALUES
  ('5c000000-0000-4000-8000-00000000000a', '5c000000-0000-4000-8000-0000000000c1',
   'dddddddd-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'cccccccc-0000-4000-8000-00000000000a', 2, 3, '2026-10-01 10:00:40+00');
INSERT INTO match_forfeits
  (id, match_id, tournament_id, forfeiting_registration_id, winner_registration_id, reason,
   score_policy, voided_at) VALUES
  ('f0f00000-0000-4000-8000-00000000000a', 'dddddddd-0000-4000-8000-00000000000a',
   '77777777-0000-4000-8000-00000000000a', 'cccccccc-0000-4000-8000-00000000000a',
   'c0f00000-0000-4000-8000-00000000000a', 'injury', 'keep_current', '2026-10-01 10:05:00+00');
-- The forfeit's two Registration keys are checked at commit (0237), and the probe never commits:
-- forced here, a mistyped id fails the seed with the key's own message, not a later check. Named,
-- not ALL, and deferred again, so every later check runs with 0237's deferral.
SET CONSTRAINTS match_forfeits_forfeiting_registration_id_fkey,
  match_forfeits_winner_registration_id_fkey IMMEDIATE;
SET CONSTRAINTS match_forfeits_forfeiting_registration_id_fkey,
  match_forfeits_winner_registration_id_fkey DEFERRED;
-- Two team Tournaments of the published Event, one published and one draft, each with a team and a
-- slot (0281). The published team's slot is its captain. The Tournaments above hold
-- Registrations, so they take no Team.
INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind) VALUES
  ('77777777-0000-4000-8000-00000000007a', 'eeeeeeee-0000-4000-8000-00000000000a', 'teams', 'Teams',
   'published', 'team'),
  ('77777777-0000-4000-8000-00000000007c', 'eeeeeeee-0000-4000-8000-00000000000a', 'teams-draft',
   'Teams draft', 'draft', 'team');
INSERT INTO teams (id, tournament_id, name, slug, size) VALUES
  ('7ea00000-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000007a', 'Probe team',
   'probe-team', 3),
  ('7ea00000-0000-4000-8000-00000000000c', '77777777-0000-4000-8000-00000000007c', 'Probe team',
   'probe-team', 3);
INSERT INTO team_slots (id, team_id, tournament_id, position, person_id, is_captain) VALUES
  ('75100000-0000-4000-8000-00000000000a', '7ea00000-0000-4000-8000-00000000000a',
   '77777777-0000-4000-8000-00000000007a', 1, 'bbbbbbbb-0000-4000-8000-00000000000a', true),
  ('75100000-0000-4000-8000-00000000000c', '7ea00000-0000-4000-8000-00000000000c',
   '77777777-0000-4000-8000-00000000007c', 1, 'bbbbbbbb-0000-4000-8000-00000000000a', false);
-- The public team's frozen rating and an acceptance (0304): with RLS off, anon would see both.
INSERT INTO team_member_ratings (id, team_id, person_id, weapon, rating) VALUES
  ('7e700000-0000-4000-8000-00000000000a', '7ea00000-0000-4000-8000-00000000000a',
   'bbbbbbbb-0000-4000-8000-00000000000a', 'longsword', 1490);
INSERT INTO team_rule_exceptions (id, team_id, kind, status, roster_key, rule_key, accepted_by_user_id) VALUES
  ('7e800000-0000-4000-8000-00000000000a', '7ea00000-0000-4000-8000-00000000000a', 'reserves',
   'breaks', 'probe-roster', 'probe-rule', '11111111-1111-4111-8111-111111111111');
-- A bout of each team Tournament, its team in red and nobody in blue yet, and who is on the piste
-- for that team: the captain's slot on the public one, number 1 with nobody named on the draft one
-- (0296).
INSERT INTO phases (id, tournament_id, type) VALUES
  ('99999999-0000-4000-8000-00000000007a', '77777777-0000-4000-8000-00000000007a', 'pool'),
  ('99999999-0000-4000-8000-00000000007c', '77777777-0000-4000-8000-00000000007c', 'pool');
INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest) VALUES
  ('ad000000-0000-4000-8000-00000000007a', '77777777-0000-4000-8000-00000000007a', 'TF_v1', '1.1.0', '{}', '{}',
   'rls-probe-7a'),
  ('ad000000-0000-4000-8000-00000000007c', '77777777-0000-4000-8000-00000000007c', 'TF_v1', '1.1.0', '{}', '{}',
   'rls-probe-7c');
INSERT INTO matches (id, phase_id, match_rules_id, red_team_id) VALUES
  ('dddddddd-0000-4000-8000-00000000007a', '99999999-0000-4000-8000-00000000007a',
   'ad000000-0000-4000-8000-00000000007a', '7ea00000-0000-4000-8000-00000000000a'),
  ('dddddddd-0000-4000-8000-00000000007c', '99999999-0000-4000-8000-00000000007c',
   'ad000000-0000-4000-8000-00000000007c', '7ea00000-0000-4000-8000-00000000000c');
INSERT INTO match_lineups (id, client_uuid, match_id, team_id, turn, position, team_slot_id, occurred_at) VALUES
  ('11e00000-0000-4000-8000-00000000000a', '11e00000-0000-4000-8000-0000000000c1',
   'dddddddd-0000-4000-8000-00000000007a', '7ea00000-0000-4000-8000-00000000000a', 1, 1,
   '75100000-0000-4000-8000-00000000000a', '2026-10-01 10:00:00+00'),
  ('11e00000-0000-4000-8000-00000000000c', '11e00000-0000-4000-8000-0000000000c2',
   'dddddddd-0000-4000-8000-00000000007c', '7ea00000-0000-4000-8000-00000000000c', 1, 1,
   NULL, '2026-10-01 10:00:00+00');
-- And place 1 of that team's declared order, the same seat (0301).
INSERT INTO match_orders (id, client_uuid, match_id, team_id, place, position, team_slot_id) VALUES
  ('0de00000-0000-4000-8000-00000000000a', '0de00000-0000-4000-8000-0000000000c1',
   'dddddddd-0000-4000-8000-00000000007a', '7ea00000-0000-4000-8000-00000000000a', 1, 1,
   '75100000-0000-4000-8000-00000000000a'),
  ('0de00000-0000-4000-8000-00000000000c', '0de00000-0000-4000-8000-0000000000c2',
   'dddddddd-0000-4000-8000-00000000007c', '7ea00000-0000-4000-8000-00000000000c', 1, 1, NULL);
-- An Armoury call of each team bout, its link, a weapon roll and the weapon it gave (0325): the
-- weapon is read with its bout, the call, the link and the roll are closed.
INSERT INTO armoury_calls (id, tournament_id) VALUES
  ('a4c00000-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000007a'),
  ('a4c00000-0000-4000-8000-00000000000c', '77777777-0000-4000-8000-00000000007c');
INSERT INTO armoury_call_matches (call_id, match_id) VALUES
  ('a4c00000-0000-4000-8000-00000000000a', 'dddddddd-0000-4000-8000-00000000007a'),
  ('a4c00000-0000-4000-8000-00000000000c', 'dddddddd-0000-4000-8000-00000000007c');
INSERT INTO armoury_rolls (id, call_id, seq, client_uuid, match_id, team_id, number, kind, face, faces, weapon) VALUES
  ('a4d00000-0000-4000-8000-00000000000a', 'a4c00000-0000-4000-8000-00000000000a', 1,
   'a4d00000-0000-4000-8000-0000000000c1', 'dddddddd-0000-4000-8000-00000000007a',
   '7ea00000-0000-4000-8000-00000000000a', 1, 'weapon', 1, 1, 'Rapier'),
  ('a4d00000-0000-4000-8000-00000000000c', 'a4c00000-0000-4000-8000-00000000000c', 1,
   'a4d00000-0000-4000-8000-0000000000c2', 'dddddddd-0000-4000-8000-00000000007c',
   '7ea00000-0000-4000-8000-00000000000c', 1, 'weapon', 1, 1, 'Rapier');
INSERT INTO match_weapons (id, match_id, team_id, number, weapon, roll_id) VALUES
  ('a4e00000-0000-4000-8000-00000000000a', 'dddddddd-0000-4000-8000-00000000007a',
   '7ea00000-0000-4000-8000-00000000000a', 1, 'Rapier', 'a4d00000-0000-4000-8000-00000000000a'),
  ('a4e00000-0000-4000-8000-00000000000c', 'dddddddd-0000-4000-8000-00000000007c',
   '7ea00000-0000-4000-8000-00000000000c', 1, 'Rapier', 'a4d00000-0000-4000-8000-00000000000c');
-- Their deferred keys, as the forfeit's above: a mistyped id fails the seed with the key's message.
SET CONSTRAINTS matches_red_team_id_fkey, match_lineups_team_slot_id_fkey, match_orders_team_slot_id_fkey IMMEDIATE;
SET CONSTRAINTS matches_red_team_id_fkey, match_lineups_team_slot_id_fkey, match_orders_team_slot_id_fkey DEFERRED;
INSERT INTO pools (id, phase_id, name) VALUES
  ('90010000-0000-4000-8000-00000000000a', '99999999-0000-4000-8000-00000000000a', 'A'),
  ('90010000-0000-4000-8000-00000000000c', '99999999-0000-4000-8000-00000000000c', 'A');
INSERT INTO lices (id, event_id, name) VALUES
  ('11ce0000-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a', 'Piste 1'),
  ('11ce0000-0000-4000-8000-00000000000b', 'eeeeeeee-0000-4000-8000-00000000000b', 'Piste 1');
INSERT INTO global_persons (id, slug, display_name, given_name, family_name) VALUES
  ('9e000000-0000-4000-8000-00000000000a', 'rls-probe-referee', 'Probe Referee', 'Probe', 'Referee');
INSERT INTO referee_assignments (id, event_id, person_id, scope_type, lice_id, pool_id, match_id) VALUES
  ('4a000000-0000-4000-8000-00000000001a', 'eeeeeeee-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', 'lice', '11ce0000-0000-4000-8000-00000000000a', NULL, NULL),
  ('4a000000-0000-4000-8000-00000000002a', 'eeeeeeee-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', 'pool', NULL, '90010000-0000-4000-8000-00000000000a', NULL),
  ('4a000000-0000-4000-8000-00000000003a', 'eeeeeeee-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', 'match', NULL, NULL, 'dddddddd-0000-4000-8000-00000000000a'),
  ('4a000000-0000-4000-8000-00000000001b', 'eeeeeeee-0000-4000-8000-00000000000b',
   '9e000000-0000-4000-8000-00000000000a', 'lice', '11ce0000-0000-4000-8000-00000000000b', NULL, NULL),
  ('4a000000-0000-4000-8000-00000000002c', 'eeeeeeee-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', 'pool', NULL, '90010000-0000-4000-8000-00000000000c', NULL),
  ('4a000000-0000-4000-8000-00000000003c', 'eeeeeeee-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', 'match', NULL, NULL, 'dddddddd-0000-4000-8000-00000000000c');
INSERT INTO leagues (id, slug, name, season_year, status, public_visibility) VALUES
  ('1eaa0000-0000-4000-8000-00000000000a', 'rls-probe-public', 'Public', 2026, 'published', true),
  ('1eaa0000-0000-4000-8000-00000000000b', 'rls-probe-private', 'Private', 2026, 'draft', false);
-- One row per League table, all of the public League: only the API writes them (0216).
INSERT INTO league_organization_roles (id, league_id, organization_id, role) VALUES
  ('1eab0000-0000-4000-8000-00000000000a', '1eaa0000-0000-4000-8000-00000000000a', 'aaaaaaaa-0000-4000-8000-000000000001', 'member');
INSERT INTO league_user_roles (id, league_id, user_id, role) VALUES
  ('1eac0000-0000-4000-8000-00000000000a', '1eaa0000-0000-4000-8000-00000000000a', '22222222-2222-4222-8222-222222222222', 'admin');
INSERT INTO league_tournament_links (id, league_id, tournament_id, status, requested_by_user_id) VALUES
  ('1ead0000-0000-4000-8000-00000000000a', '1eaa0000-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a', 'approved',
   '11111111-1111-4111-8111-111111111111');
INSERT INTO league_tournament_results
  (id, league_id, tournament_id, event_id, global_person_id, ranking_group_key, final_rank) VALUES
  ('1eae0000-0000-4000-8000-00000000000a', '1eaa0000-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'eeeeeeee-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a', 'longsword', 1);
INSERT INTO league_rankings (id, league_id, ranking_group_key, global_person_id, rank, position) VALUES
  ('1eaf0000-0000-4000-8000-00000000000a', '1eaa0000-0000-4000-8000-00000000000a', 'longsword', '9e000000-0000-4000-8000-00000000000a', 1, 1);
INSERT INTO fighter_manual_medals (id, global_person_id, competition, year, rank, weapon) VALUES
  ('ed000000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a', 'Open de Lyon', 2024, 3, 'Longsword');
INSERT INTO penalty_rulesets (id, code, version, name, owner_organization_id, built_in, public_visibility) VALUES
  ('fe000000-0000-4000-8000-00000000000a', 'rls-probe-club', '1', 'Club', 'aaaaaaaa-0000-4000-8000-000000000001',
   false, false);
-- An entry and a published snapshot of the club's penalty ruleset: only the API writes them (0226).
INSERT INTO penalty_ruleset_entries (id, ruleset_id, group_number, ref_number, short_name, description, sanctions) VALUES
  ('fe100000-0000-4000-8000-00000000000a', 'fe000000-0000-4000-8000-00000000000a', 1, 1, 'Probe', 'Probe entry',
   '["warning"]');
INSERT INTO penalty_ruleset_versions
  (id, penalty_ruleset_id, version, name, accumulation_scope, yellow_card_points, red_card_points,
   black_card_points, first_black_card_forfeit, second_black_card_forfeit, forfeit_rules) VALUES
  ('fe200000-0000-4000-8000-00000000000a', 'fe000000-0000-4000-8000-00000000000a', '1', 'Club', 'match', 0, 1, 0,
   'match', 'tournament',
   (SELECT forfeit_rules FROM penalty_rulesets WHERE id = 'fe000000-0000-4000-8000-00000000000a'));
-- The record of a re-pin of the published Tournament: only the API writes it (0227).
INSERT INTO tournament_ruleset_repins
  (id, event_id, tournament_id, from_code, from_version, to_code, to_version, justification, ranking_compatible) VALUES
  ('7e900000-0000-4000-8000-00000000000a', 'eeeeeeee-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000000a',
   'TF_v1', '1.0.0', 'TF_v1', '1.1.0', 'The 2026-10 end rule applies from today.', true);
-- The club's own scoring ruleset and its published snapshot: only the API writes them (0225).
-- A formula row holds the end decision it was published with (0228); its snapshot copies it.
INSERT INTO custom_rulesets (id, code, version, name, status, owner_organization_id, decision_edition) VALUES
  ('c5000000-0000-4000-8000-00000000000a', 'rls-probe-club-scoring', '1.0.0', 'Club scoring', 'published',
   'aaaaaaaa-0000-4000-8000-000000000001', '2026-10');
INSERT INTO custom_ruleset_versions (id, custom_ruleset_id, version, name, score_formula, constants, tiebreakers, decision_edition) VALUES
  ('c5100000-0000-4000-8000-00000000000a', 'c5000000-0000-4000-8000-00000000000a', '1.0.0', 'Club scoring',
   '{}', '{}', '[]', '2026-10');
-- FightBook (0263): a free-date request between two fighters, a private note on it and a block.
-- All three tables are deny-all: anon reads none of them.
INSERT INTO global_persons (id, slug, display_name, given_name, family_name) VALUES
  ('9e000000-0000-4000-8000-00000000000b', 'rls-probe-sparrer', 'Probe Sparrer', 'Probe', 'Sparrer');
INSERT INTO spar_requests
  (id, asker_global_person_id, receiver_global_person_id, kind, spar_day, zone, place, weapons, expires_at) VALUES
  ('5b000000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000b', 'free', '2026-05-22', 'Europe/Paris', 'Salle Probe',
   ARRAY['Longsword'], '2026-05-22T22:00:00Z');
INSERT INTO spar_private_notes (id, spar_request_id, author_global_person_id, body) VALUES
  ('5c000000-0000-4000-8000-00000000000a', '5b000000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000b', 'Probe note');
INSERT INTO fightbook_blocks (id, blocker_global_person_id, blocked_global_person_id) VALUES
  ('5d000000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000b',
   '9e000000-0000-4000-8000-00000000000a');
-- FightBook after the spar (0267): a thank-you, an anonymous review and a favourite. The request
-- above is still `free` and pending; the rows hang from it (the CHECKs do not test the status).
INSERT INTO spar_thanks (id, spar_request_id, author_global_person_id, subject_global_person_id, stars, body) VALUES
  ('5e000000-0000-4000-8000-00000000000a', '5b000000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000b', 5, 'Probe thanks');
INSERT INTO spar_anonymous_reviews (id, spar_request_id, author_global_person_id, subject_global_person_id, stars) VALUES
  ('5f000000-0000-4000-8000-00000000000a', '5b000000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000b', '9e000000-0000-4000-8000-00000000000a', 4);
INSERT INTO fightbook_favourites (id, owner_global_person_id, favourite_global_person_id) VALUES
  ('5a000000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000b');
-- FightBook safety flags (0269): a flag on the request above and its admin row. Written directly:
-- the CHECKs do not test the request's status.
INSERT INTO spar_flags
  (id, spar_request_id, reporter_global_person_id, subject_global_person_id, kind, spar_day, place, weapons,
   reason, body, created_at) VALUES
  ('5f100000-0000-4000-8000-00000000000a', '5b000000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000b', 'free', '2026-05-22',
   'Salle Probe', ARRAY['Longsword'], 'too_hard', 'Probe flag', '2026-05-22T20:00:00Z');
INSERT INTO spar_flag_admin (flag_id) VALUES ('5f100000-0000-4000-8000-00000000000a');
-- FightBook floor tools (0270): free now, an open call and its answer, a QR code. Deny-all.
INSERT INTO fightbook_free_now (id, global_person_id, event_id, until) VALUES
  ('5f200000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a',
   'eeeeeeee-0000-4000-8000-00000000000a', '2026-05-22T15:00:00Z');
INSERT INTO spar_open_calls
  (id, poster_global_person_id, event_id, spar_day, zone, spar_time, weapons, closes_at) VALUES
  ('5f300000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a',
   'eeeeeeee-0000-4000-8000-00000000000a', '2026-05-22', 'Europe/Paris', '14:00', ARRAY['Longsword'],
   '2026-05-22T12:00:00Z');
INSERT INTO spar_open_call_answers (id, call_id, answerer_global_person_id) VALUES
  ('5f400000-0000-4000-8000-00000000000a', '5f300000-0000-4000-8000-00000000000a',
   '9e000000-0000-4000-8000-00000000000b');
INSERT INTO fightbook_qr_codes (id, token_hash, global_person_id, expires_at) VALUES
  ('5f500000-0000-4000-8000-00000000000a', repeat('0', 64), '9e000000-0000-4000-8000-00000000000a',
   '2026-05-22T12:05:00Z');
-- FightBook daily limit (0271): one fighter's "at most 3 spars a day". Deny-all.
INSERT INTO fightbook_daily_limits (id, global_person_id, daily_limit) VALUES
  ('5f600000-0000-4000-8000-00000000000a', '9e000000-0000-4000-8000-00000000000a', 3);
