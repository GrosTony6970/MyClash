/**
 * The rows and the keys the cascade probe (`db-cascade-probe.mjs`) names: the seed's ids
 * (`packages/db/fixtures/cascade-probe-seed.sql`), the keys checked at commit, every seeded row, and
 * the deletes that must be refused with the keys that may refuse them.
 */
import { PHOTO_SEEDED, REPORT_SEEDED } from './photo-tombstone-probe.mjs';

export const CLUB = 'ca5c0000-0000-4000-8000-000000000001';
export const EVENT = 'ca5c0000-0000-4000-8000-0000000000e1';
export const TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000000f1';
export const PHASE = 'ca5c0000-0000-4000-8000-0000000000b1';
export const COPY = 'ca5c0000-0000-4000-8000-0000000000d1';
export const RED_PERSON = 'ca5c0000-0000-4000-8000-000000000101';
export const RED = 'ca5c0000-0000-4000-8000-000000000201';
export const BOUT = 'ca5c0000-0000-4000-8000-000000000301';
export const TEAM_TOURNAMENT = 'ca5c0000-0000-4000-8000-0000000000f2';
export const TEAM_BOUT = 'ca5c0000-0000-4000-8000-000000000c31';
export const TEAM_SLOT = 'ca5c0000-0000-4000-8000-000000000c21';
// Who is on the piste for the team bout's red side (0296).
export const LINEUP = 'ca5c0000-0000-4000-8000-000000000c61';
// A place of the red team's declared order, naming the slot (0301).
export const ORDER = 'ca5c0000-0000-4000-8000-000000000c81';
// A hit, a card and a protest of the team bout, stamped with its slot (0297).
export const STAMPED_HIT = 'ca5c0000-0000-4000-8000-000000000c71';
export const STAMPED_CARD = 'ca5c0000-0000-4000-8000-000000000c73';
export const STAMPED_PROTEST = 'ca5c0000-0000-4000-8000-000000000c75';
// The red side and the winner of the team bout, and the winner of its forfeit.
export const TEAM = 'ca5c0000-0000-4000-8000-000000000c11';
export const REFEREE = 'ca5c0000-0000-4000-8000-000000000701';
export const SKILL = 'cascade-probe-skill';
export const PLAN = 'ca5c0000-0000-4000-8000-000000000a01';

/**
 * The keys checked at commit, sorted: the nine 0237 made deferred, the team slot's Person (0281),
 * the Team sides of a Match and of a forfeit (0282), the slot of a line-up (0296), the slot of a
 * stamp: a hit's two, a card's and a protest's (0297), the slot of a declared order (0301).
 */
export const DEFERRED_KEYS = [
  'event_slot_config_default_skills_skill_id_fkey',
  'exchanges_blue_team_slot_id_fkey',
  'exchanges_red_team_slot_id_fkey',
  'match_forfeits_forfeiting_registration_id_fkey',
  'match_forfeits_forfeiting_team_id_fkey',
  'match_forfeits_winner_registration_id_fkey',
  'match_forfeits_winner_team_id_fkey',
  'match_lineups_team_slot_id_fkey',
  'match_orders_team_slot_id_fkey',
  'match_penalties_team_slot_id_fkey',
  'match_protests_team_slot_id_fkey',
  'matches_blue_registration_id_fkey',
  'matches_blue_team_id_fkey',
  'matches_match_rules_id_fkey',
  'matches_red_registration_id_fkey',
  'matches_red_team_id_fkey',
  'referee_compensation_event_settings_plan_id_fkey',
  'registrations_person_id_fkey',
  'team_slots_person_id_fkey',
  'tournament_slot_allowed_skills_skill_id_fkey',
];

/** Every seeded row, by table and key: what must exist after the seed and be gone at the end. */
export const SEEDED = [
  ['organizations', 'id', CLUB],
  ['events', 'id', EVENT],
  ['lices', 'id', 'ca5c0000-0000-4000-8000-0000000000a1'],
  ['tournaments', 'id', TOURNAMENT],
  ['phases', 'id', PHASE],
  ['pools', 'id', 'ca5c0000-0000-4000-8000-0000000000c1'],
  ['match_rules', 'id', COPY],
  ['persons', 'id', RED_PERSON],
  ['persons', 'id', 'ca5c0000-0000-4000-8000-000000000102'],
  ['registrations', 'id', RED],
  ['registrations', 'id', 'ca5c0000-0000-4000-8000-000000000202'],
  ['matches', 'id', BOUT],
  ['matches', 'id', 'ca5c0000-0000-4000-8000-000000000302'],
  ['exchanges', 'id', 'ca5c0000-0000-4000-8000-000000000401'],
  ['match_penalties', 'id', 'ca5c0000-0000-4000-8000-000000000501'],
  ['match_protests', 'id', 'ca5c0000-0000-4000-8000-000000000521'],
  ['match_score_corrections', 'id', 'ca5c0000-0000-4000-8000-000000000541'],
  ['match_forfeits', 'id', 'ca5c0000-0000-4000-8000-000000000601'],
  ['match_forfeits', 'id', 'ca5c0000-0000-4000-8000-000000000602'],
  ['global_persons', 'id', REFEREE],
  ['referee_assignments', 'id', 'ca5c0000-0000-4000-8000-000000000801'],
  ['referee_skills', 'id', SKILL],
  ['tournament_slot_config', 'id', 'ca5c0000-0000-4000-8000-000000000901'],
  ['tournament_slot_allowed_skills', 'skill_id', SKILL],
  ['event_slot_config_default', 'id', 'ca5c0000-0000-4000-8000-000000000902'],
  ['event_slot_config_default_skills', 'skill_id', SKILL],
  ['referee_compensation_plans', 'id', PLAN],
  ['referee_compensation_event_settings', 'plan_id', PLAN],
  // A team Tournament of the Event, its phase and copy of the rules, a team and a named slot (0281).
  ['tournaments', 'id', TEAM_TOURNAMENT],
  ['phases', 'id', 'ca5c0000-0000-4000-8000-0000000000b2'],
  ['match_rules', 'id', 'ca5c0000-0000-4000-8000-0000000000d2'],
  ['teams', 'id', 'ca5c0000-0000-4000-8000-000000000c11'],
  ['team_slots', 'id', TEAM_SLOT],
  // A second team, a team bout with a winner, its forfeit and a protest (0282).
  ['teams', 'id', 'ca5c0000-0000-4000-8000-000000000c12'],
  ['matches', 'id', TEAM_BOUT],
  ['match_forfeits', 'id', 'ca5c0000-0000-4000-8000-000000000c41'],
  ['match_protests', 'id', 'ca5c0000-0000-4000-8000-000000000c51'],
  ['match_score_corrections', 'id', 'ca5c0000-0000-4000-8000-000000000c61'],
  // Who is on the piste for its red team (0296).
  ['match_lineups', 'id', LINEUP],
  // A place of its red team's declared order, naming the slot (0301).
  ['match_orders', 'id', ORDER],
  // A hit, a card and a protest stamped with its slot (0297).
  ['exchanges', 'id', STAMPED_HIT],
  ['match_penalties', 'id', STAMPED_CARD],
  ['match_protests', 'id', STAMPED_PROTEST],
  PHOTO_SEEDED,
  REPORT_SEEDED,
];

/** Each delete that must be refused (23503), and the keys that may refuse it. */
export const REFUSALS = [
  [
    'a registration a bout names',
    (tx) => tx`DELETE FROM registrations WHERE id = ${RED}`,
    [
      'matches_red_registration_id_fkey',
      'matches_blue_registration_id_fkey',
      'match_forfeits_winner_registration_id_fkey',
      'match_forfeits_forfeiting_registration_id_fkey',
    ],
  ],
  [
    'a person with a registration',
    (tx) => tx`DELETE FROM persons WHERE id = ${RED_PERSON}`,
    ['registrations_person_id_fkey'],
  ],
  [
    'a team a bout names',
    (tx) => tx`DELETE FROM teams WHERE id = ${TEAM}`,
    [
      'matches_red_team_id_fkey',
      'matches_blue_team_id_fkey',
      'match_forfeits_winner_team_id_fkey',
      'match_forfeits_forfeiting_team_id_fkey',
    ],
  ],
  [
    'a Slot a line-up, a declared order and a stamp name',
    (tx) => tx`DELETE FROM team_slots WHERE id = ${TEAM_SLOT}`,
    [
      'match_lineups_team_slot_id_fkey',
      'match_orders_team_slot_id_fkey',
      'exchanges_red_team_slot_id_fkey',
      'exchanges_blue_team_slot_id_fkey',
      'match_penalties_team_slot_id_fkey',
      'match_protests_team_slot_id_fkey',
    ],
  ],
  [
    'the copy a bout holds',
    (tx) => tx`DELETE FROM match_rules WHERE id = ${COPY}`,
    ['matches_match_rules_id_fkey'],
  ],
  [
    'a referee skill slots list',
    (tx) => tx`DELETE FROM referee_skills WHERE id = ${SKILL}`,
    [
      'tournament_slot_allowed_skills_skill_id_fkey',
      'event_slot_config_default_skills_skill_id_fkey',
    ],
  ],
  [
    'a plan an Event uses',
    (tx) => tx`DELETE FROM referee_compensation_plans WHERE id = ${PLAN}`,
    ['referee_compensation_event_settings_plan_id_fkey'],
  ],
];
