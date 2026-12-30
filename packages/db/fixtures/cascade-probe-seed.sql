-- cascade-probe-seed.sql — the rows `scripts/db-cascade-probe.mjs` COMMITS, then deletes (0237).
--
-- Unlike the RLS seed, these rows are committed before any delete is tried: Postgres re-checks
-- every key of a row written by the same transaction, so a delete of rows seeded in its own
-- transaction tests something no real delete does. The probe deletes them all at the end, by the
-- club delete it tests, then the referee's profile, which is no club's.
--
-- One club, one Event and one Tournament, with what a played Event holds: a piste, a Pool, two
-- Fighters, the copy of the rules, a bout with a piste, a Pool, both Fighters and a winner, its
-- exchange, a card and a forfeit, a second bout, a referee on the bout, a referee skill two slots
-- list, a compensation plan the Event uses. And a second, team Tournament with its own phase and
-- copy of the rules, two teams, a slot naming the Blue Fighter (0281), a team bout with a winner,
-- its forfeit and a protest (0282), who is on the piste for its red team (0296), and a hit, a card
-- and a protest stamped with that team's slot (0297). Every key checked at commit (the nine of 0237,
-- the slot's Person of 0281, the Team sides of a bout and a forfeit of 0282, the line-up's slot of
-- 0296, the slot of a hit's two stamps, a card's and a protest's of 0297) has a row on it.
-- Ids start with `ca5c`, apart from the RLS seed's.

INSERT INTO organizations (id, slug, name) VALUES
  ('ca5c0000-0000-4000-8000-000000000001', 'cascade-probe-club', 'Cascade Probe Club');
INSERT INTO events (id, organization_id, slug, name, start_date, end_date, status, event_kind) VALUES
  ('ca5c0000-0000-4000-8000-0000000000e1', 'ca5c0000-0000-4000-8000-000000000001', 'cascade-probe',
   'Cascade', '2026-10-01', '2026-10-01', 'published', 'standard');
INSERT INTO lices (id, event_id, name) VALUES
  ('ca5c0000-0000-4000-8000-0000000000a1', 'ca5c0000-0000-4000-8000-0000000000e1', 'Piste 1');
INSERT INTO tournaments (id, event_id, slug, name, status) VALUES
  ('ca5c0000-0000-4000-8000-0000000000f1', 'ca5c0000-0000-4000-8000-0000000000e1', 'ls', 'LS',
   'published');
INSERT INTO phases (id, tournament_id, type) VALUES
  ('ca5c0000-0000-4000-8000-0000000000b1', 'ca5c0000-0000-4000-8000-0000000000f1', 'pool');
INSERT INTO pools (id, phase_id, name) VALUES
  ('ca5c0000-0000-4000-8000-0000000000c1', 'ca5c0000-0000-4000-8000-0000000000b1', 'A');
INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest) VALUES
  ('ca5c0000-0000-4000-8000-0000000000d1', 'ca5c0000-0000-4000-8000-0000000000f1', 'TF_v1', '1.1.0',
   '{}', '{}', 'cascade-probe');
INSERT INTO persons (id, event_id, given_name, family_name) VALUES
  ('ca5c0000-0000-4000-8000-000000000101', 'ca5c0000-0000-4000-8000-0000000000e1', 'Red', 'Fighter'),
  ('ca5c0000-0000-4000-8000-000000000102', 'ca5c0000-0000-4000-8000-0000000000e1', 'Blue', 'Fighter');
INSERT INTO registrations (id, tournament_id, person_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000201', 'ca5c0000-0000-4000-8000-0000000000f1',
   'ca5c0000-0000-4000-8000-000000000101'),
  ('ca5c0000-0000-4000-8000-000000000202', 'ca5c0000-0000-4000-8000-0000000000f1',
   'ca5c0000-0000-4000-8000-000000000102');
INSERT INTO matches (id, phase_id, match_rules_id, lice_id, pool_id, red_registration_id,
                     blue_registration_id, winner_registration_id, status) VALUES
  ('ca5c0000-0000-4000-8000-000000000301', 'ca5c0000-0000-4000-8000-0000000000b1',
   'ca5c0000-0000-4000-8000-0000000000d1', 'ca5c0000-0000-4000-8000-0000000000a1',
   'ca5c0000-0000-4000-8000-0000000000c1', 'ca5c0000-0000-4000-8000-000000000201',
   'ca5c0000-0000-4000-8000-000000000202', 'ca5c0000-0000-4000-8000-000000000201', 'completed'),
  ('ca5c0000-0000-4000-8000-000000000302', 'ca5c0000-0000-4000-8000-0000000000b1',
   'ca5c0000-0000-4000-8000-0000000000d1', 'ca5c0000-0000-4000-8000-0000000000a1',
   'ca5c0000-0000-4000-8000-0000000000c1', 'ca5c0000-0000-4000-8000-000000000202',
   'ca5c0000-0000-4000-8000-000000000201', NULL, 'scheduled');
INSERT INTO exchanges (id, client_uuid, match_id, sequence, type, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000401', 'ca5c0000-0000-4000-8000-000000000411',
   'ca5c0000-0000-4000-8000-000000000301', 1, 'clean', '2026-10-01T10:00:00Z');
INSERT INTO match_penalties (id, client_uuid, match_id, tournament_id, registration_id, sequence, card, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000501', 'ca5c0000-0000-4000-8000-000000000511',
   'ca5c0000-0000-4000-8000-000000000301', 'ca5c0000-0000-4000-8000-0000000000f1',
   'ca5c0000-0000-4000-8000-000000000202', 1, 'yellow', '2026-10-01T10:01:00Z');
INSERT INTO match_protests (id, client_uuid, match_id, tournament_id, registration_id, sequence, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000521', 'ca5c0000-0000-4000-8000-000000000531',
   'ca5c0000-0000-4000-8000-000000000301', 'ca5c0000-0000-4000-8000-0000000000f1',
   'ca5c0000-0000-4000-8000-000000000201', 2, '2026-10-01T10:01:30Z');
INSERT INTO match_score_corrections (id, client_uuid, match_id, tournament_id, registration_id, points, sequence, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000541', 'ca5c0000-0000-4000-8000-000000000551',
   'ca5c0000-0000-4000-8000-000000000301', 'ca5c0000-0000-4000-8000-0000000000f1',
   'ca5c0000-0000-4000-8000-000000000201', 2, 3, '2026-10-01T10:01:40Z');
INSERT INTO match_forfeits (id, match_id, tournament_id, forfeiting_registration_id, winner_registration_id,
                            reason, score_policy) VALUES
  ('ca5c0000-0000-4000-8000-000000000601', 'ca5c0000-0000-4000-8000-000000000301',
   'ca5c0000-0000-4000-8000-0000000000f1', 'ca5c0000-0000-4000-8000-000000000202',
   'ca5c0000-0000-4000-8000-000000000201', 'injury', 'keep_current');
-- A forfeit of the same bout a reserve closed (0295), beside its live one: the bout holds both, and
-- every delete above takes both.
INSERT INTO match_forfeits (id, match_id, tournament_id, forfeiting_registration_id, winner_registration_id,
                            reason, score_policy, replacement_registration_id, replaced_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000602', 'ca5c0000-0000-4000-8000-000000000301',
   'ca5c0000-0000-4000-8000-0000000000f1', 'ca5c0000-0000-4000-8000-000000000201',
   'ca5c0000-0000-4000-8000-000000000202', 'injury', 'keep_current',
   'ca5c0000-0000-4000-8000-000000000202', '2026-10-01T09:00:00Z');
INSERT INTO global_persons (id, slug, display_name, given_name, family_name) VALUES
  ('ca5c0000-0000-4000-8000-000000000701', 'cascade-probe-referee', 'Probe Referee', 'Probe', 'Referee');
INSERT INTO referee_assignments (id, event_id, person_id, scope_type, match_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000801', 'ca5c0000-0000-4000-8000-0000000000e1',
   'ca5c0000-0000-4000-8000-000000000701', 'match', 'ca5c0000-0000-4000-8000-000000000301');
INSERT INTO referee_skills (id, name, event_id, is_system) VALUES
  ('cascade-probe-skill', 'Probe skill', 'ca5c0000-0000-4000-8000-0000000000e1', false);
INSERT INTO tournament_slot_config (id, tournament_id, phase_type, slot_index) VALUES
  ('ca5c0000-0000-4000-8000-000000000901', 'ca5c0000-0000-4000-8000-0000000000f1', 'pool', 1);
INSERT INTO tournament_slot_allowed_skills (slot_config_id, skill_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000901', 'cascade-probe-skill');
INSERT INTO event_slot_config_default (id, event_id, phase_type, slot_index) VALUES
  ('ca5c0000-0000-4000-8000-000000000902', 'ca5c0000-0000-4000-8000-0000000000e1', 'pool', 1);
INSERT INTO event_slot_config_default_skills (slot_config_id, skill_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000902', 'cascade-probe-skill');
INSERT INTO referee_compensation_plans (id, name, organization_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000a01', 'Probe plan', 'ca5c0000-0000-4000-8000-000000000001');
INSERT INTO referee_compensation_event_settings (event_id, plan_id) VALUES
  ('ca5c0000-0000-4000-8000-0000000000e1', 'ca5c0000-0000-4000-8000-000000000a01');
-- The team Tournament (0281). The Blue Fighter also holds its team's first seat: a Person of the
-- Event may fight in an individual and a team Tournament.
INSERT INTO tournaments (id, event_id, slug, name, status, entrant_kind) VALUES
  ('ca5c0000-0000-4000-8000-0000000000f2', 'ca5c0000-0000-4000-8000-0000000000e1', 'ls-teams',
   'LS teams', 'published', 'team');
INSERT INTO phases (id, tournament_id, type) VALUES
  ('ca5c0000-0000-4000-8000-0000000000b2', 'ca5c0000-0000-4000-8000-0000000000f2', 'pool');
INSERT INTO match_rules (id, tournament_id, ruleset_code, ruleset_version, ruleset_config, scoring_config_json, digest) VALUES
  ('ca5c0000-0000-4000-8000-0000000000d2', 'ca5c0000-0000-4000-8000-0000000000f2', 'TF_v1', '1.1.0',
   '{}', '{}', 'cascade-probe-teams');
INSERT INTO teams (id, tournament_id, name, slug, size) VALUES
  ('ca5c0000-0000-4000-8000-000000000c11', 'ca5c0000-0000-4000-8000-0000000000f2', 'Probe team',
   'probe-team', 3);
INSERT INTO team_slots (id, team_id, tournament_id, position, person_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000c21', 'ca5c0000-0000-4000-8000-000000000c11',
   'ca5c0000-0000-4000-8000-0000000000f2', 1, 'ca5c0000-0000-4000-8000-000000000102');
-- A second team, and a team bout between the two (0282). Its winner team is cleared (SET NULL)
-- when a delete takes the teams before the bout; its forfeit and protest name the second team.
INSERT INTO teams (id, tournament_id, name, slug, size) VALUES
  ('ca5c0000-0000-4000-8000-000000000c12', 'ca5c0000-0000-4000-8000-0000000000f2', 'Rival team',
   'rival-team', 3);
INSERT INTO matches (id, phase_id, match_rules_id, red_team_id, blue_team_id, winner_team_id, status) VALUES
  ('ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-0000000000b2',
   'ca5c0000-0000-4000-8000-0000000000d2', 'ca5c0000-0000-4000-8000-000000000c11',
   'ca5c0000-0000-4000-8000-000000000c12', 'ca5c0000-0000-4000-8000-000000000c11', 'completed');
INSERT INTO match_forfeits (id, match_id, tournament_id, forfeiting_team_id, winner_team_id, reason,
                            score_policy) VALUES
  ('ca5c0000-0000-4000-8000-000000000c41', 'ca5c0000-0000-4000-8000-000000000c31',
   'ca5c0000-0000-4000-8000-0000000000f2', 'ca5c0000-0000-4000-8000-000000000c12',
   'ca5c0000-0000-4000-8000-000000000c11', 'injury', 'keep_current');
INSERT INTO match_protests (id, client_uuid, match_id, tournament_id, team_id, sequence, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000c51', 'ca5c0000-0000-4000-8000-000000000c52',
   'ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-0000000000f2',
   'ca5c0000-0000-4000-8000-000000000c12', 1, '2026-10-01T11:00:00Z');
INSERT INTO match_score_corrections (id, client_uuid, match_id, tournament_id, team_id, points, sequence, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000c61', 'ca5c0000-0000-4000-8000-000000000c62',
   'ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-0000000000f2',
   'ca5c0000-0000-4000-8000-000000000c12', -2, 2, '2026-10-01T11:00:10Z');
-- Who is on the piste for the red team: the seat its slot names (0296).
INSERT INTO match_lineups (id, client_uuid, match_id, team_id, turn, position, team_slot_id, occurred_at) VALUES
  ('ca5c0000-0000-4000-8000-000000000c61', 'ca5c0000-0000-4000-8000-000000000c62',
   'ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-000000000c11', 1, 1,
   'ca5c0000-0000-4000-8000-000000000c21', '2026-10-01T10:59:00Z');
-- Place 1 of the red team's declared order: the seat its slot names (0301).
INSERT INTO match_orders (id, client_uuid, match_id, team_id, place, position, team_slot_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000c81', 'ca5c0000-0000-4000-8000-000000000c82',
   'ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-000000000c11', 1, 1,
   'ca5c0000-0000-4000-8000-000000000c21');
-- A hit of that bout stamped with the slot on both colours, so each of its two keys has a row, and
-- a card and a protest of its red team stamped with it (0297).
INSERT INTO exchanges (id, client_uuid, match_id, sequence, type, occurred_at, red_team_slot_id,
                       red_position, blue_team_slot_id, blue_position) VALUES
  ('ca5c0000-0000-4000-8000-000000000c71', 'ca5c0000-0000-4000-8000-000000000c72',
   'ca5c0000-0000-4000-8000-000000000c31', 1, 'clean', '2026-10-01T11:01:00Z',
   'ca5c0000-0000-4000-8000-000000000c21', 1, 'ca5c0000-0000-4000-8000-000000000c21', 1);
INSERT INTO match_penalties (id, client_uuid, match_id, tournament_id, team_id, sequence, card, occurred_at,
                             team_slot_id, position) VALUES
  ('ca5c0000-0000-4000-8000-000000000c73', 'ca5c0000-0000-4000-8000-000000000c74',
   'ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-0000000000f2',
   'ca5c0000-0000-4000-8000-000000000c11', 1, 'yellow', '2026-10-01T11:02:00Z',
   'ca5c0000-0000-4000-8000-000000000c21', 1);
INSERT INTO match_protests (id, client_uuid, match_id, tournament_id, team_id, sequence, occurred_at,
                            team_slot_id, position) VALUES
  ('ca5c0000-0000-4000-8000-000000000c75', 'ca5c0000-0000-4000-8000-000000000c76',
   'ca5c0000-0000-4000-8000-000000000c31', 'ca5c0000-0000-4000-8000-0000000000f2',
   'ca5c0000-0000-4000-8000-000000000c11', 2, '2026-10-01T11:03:00Z',
   'ca5c0000-0000-4000-8000-000000000c21', 1);
-- A photo on the Event, tagged with its Tournament: every delete path must queue its two keys
-- (0250). Synthetic keys; no image exists anywhere.
INSERT INTO event_photos (id, event_id, tournament_id, status, device_id, original_key, preview_key,
                          byte_size, crc32) VALUES
  ('ca5c0000-0000-4000-8000-000000000b01', 'ca5c0000-0000-4000-8000-0000000000e1',
   'ca5c0000-0000-4000-8000-0000000000f1', 'approved', 'ca5c0000-0000-4000-8000-000000000b02',
   'events/ca5c0000-0000-4000-8000-0000000000e1/ca5c0000-0000-4000-8000-000000000b01/original.jpg',
   'events/ca5c0000-0000-4000-8000-0000000000e1/ca5c0000-0000-4000-8000-000000000b01/preview.jpg',
   1024, 0);
-- A phone's Report of that photo: it must go with the photo on every path (0252).
INSERT INTO event_photo_reports (photo_id, device_id) VALUES
  ('ca5c0000-0000-4000-8000-000000000b01', 'ca5c0000-0000-4000-8000-000000000b03');
