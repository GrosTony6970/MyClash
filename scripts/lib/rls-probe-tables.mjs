/**
 * The seeded rows each check of `db-rls-probe.mjs` names: what anon must see and must not, the
 * private columns, the tables only the API writes, and the organisation admin who tries the writes.
 * Every key is in packages/db/fixtures/rls-probe-seed.sql.
 */

/** The seeded score correction, read as its bout is and written by the API alone (0376). */
const CORRECTION = '5c000000-0000-4000-8000-00000000000a';
/** Per table, the seeded keys anon must see and the ones it must not. Keys are in the seed file. */
export const VERDICTS = [
  {
    table: 'events',
    key: 'id',
    visible: ['eeeeeeee-0000-4000-8000-00000000000a'],
    hidden: ['eeeeeeee-0000-4000-8000-00000000000b'],
  },
  {
    table: 'tournaments',
    key: 'id',
    visible: ['77777777-0000-4000-8000-00000000000a', '77777777-0000-4000-8000-00000000007a'],
    hidden: [
      '77777777-0000-4000-8000-00000000000b',
      '77777777-0000-4000-8000-00000000000c',
      '77777777-0000-4000-8000-00000000000d',
      '77777777-0000-4000-8000-00000000007c',
    ],
  },
  {
    table: 'phases',
    key: 'id',
    visible: ['99999999-0000-4000-8000-00000000000a'],
    hidden: ['99999999-0000-4000-8000-00000000000b', '99999999-0000-4000-8000-00000000000c'],
  },
  {
    table: 'matches',
    key: 'id',
    visible: ['dddddddd-0000-4000-8000-00000000000a'],
    hidden: ['dddddddd-0000-4000-8000-00000000000b', 'dddddddd-0000-4000-8000-00000000000c'],
  },
  {
    table: 'registrations',
    key: 'id',
    visible: ['cccccccc-0000-4000-8000-00000000000a'],
    hidden: ['cccccccc-0000-4000-8000-00000000000c'],
  },
  // A team and its slot are read with their Tournament (0281): the draft team Tournament's are
  // hidden although its Event is published.
  {
    table: 'teams',
    key: 'id',
    visible: ['7ea00000-0000-4000-8000-00000000000a'],
    hidden: ['7ea00000-0000-4000-8000-00000000000c'],
  },
  {
    table: 'team_slots',
    key: 'id',
    visible: ['75100000-0000-4000-8000-00000000000a'],
    hidden: ['75100000-0000-4000-8000-00000000000c'],
  },
  // A frozen rating and an acceptance have no rule (0304): hidden even on the public team.
  {
    table: 'team_member_ratings',
    key: 'id',
    visible: [],
    hidden: ['7e700000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'team_rule_exceptions',
    key: 'id',
    visible: [],
    hidden: ['7e800000-0000-4000-8000-00000000000a'],
  },
  // What a check did to a referee duty has no rule (0312).
  {
    table: 'referee_duty_changes',
    key: 'id',
    visible: [],
    hidden: ['dc400000-0000-4000-8000-00000000000a'],
  },
  // What an organiser changed on the plan of a public Event has no rule (0357).
  {
    table: 'schedule_changes',
    key: 'id',
    visible: [],
    hidden: ['5c400000-0000-4000-8000-00000000000a'],
  },
  // What an organiser answered about level Fighters has no rule (0359).
  {
    table: 'level_picks',
    key: 'id',
    visible: [],
    hidden: ['1e7e0000-0000-4000-8000-00000000000a'],
  },
  // A note that a name entered a bout has no rule (0311): hidden even for a public bout.
  {
    table: 'bout_name_arrivals',
    key: 'id',
    visible: [],
    hidden: ['a4400000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'referee_assignments',
    key: 'id',
    visible: [
      '4a000000-0000-4000-8000-00000000001a',
      '4a000000-0000-4000-8000-00000000002a',
      '4a000000-0000-4000-8000-00000000003a',
    ],
    hidden: [
      '4a000000-0000-4000-8000-00000000001b',
      '4a000000-0000-4000-8000-00000000002c',
      '4a000000-0000-4000-8000-00000000003c',
    ],
  },
  {
    table: 'leagues',
    key: 'id',
    visible: ['1eaa0000-0000-4000-8000-00000000000a'],
    hidden: ['1eaa0000-0000-4000-8000-00000000000b'],
  },
  {
    table: 'penalty_rulesets',
    key: 'id',
    visible: [],
    hidden: ['fe000000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'penalty_ruleset_entries',
    key: 'id',
    visible: [],
    hidden: ['fe100000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'custom_rulesets',
    key: 'id',
    visible: [],
    hidden: ['c5000000-0000-4000-8000-00000000000a'],
  },
  // What is recorded on a public bout stays public once only the API writes it (0238).
  { table: 'exchanges', key: 'id', visible: ['ec000000-0000-4000-8000-00000000000a'], hidden: [] },
  {
    table: 'match_events',
    key: 'id',
    visible: ['e7000000-0000-4000-8000-00000000000a'],
    hidden: [],
  },
  {
    table: 'match_penalties',
    key: 'id',
    visible: ['ca000000-0000-4000-8000-00000000000a'],
    hidden: [],
  },
  // A protest is read as the card beside it (0276).
  {
    table: 'match_protests',
    key: 'id',
    visible: ['b7000000-0000-4000-8000-00000000000a'],
    hidden: [],
  },
  { table: 'match_score_corrections', key: 'id', visible: [CORRECTION], hidden: [] },
  // Who is on the piste is read with its bout: the draft team Tournament's is hidden (0296).
  {
    table: 'match_lineups',
    key: 'id',
    visible: ['11e00000-0000-4000-8000-00000000000a'],
    hidden: ['11e00000-0000-4000-8000-00000000000c'],
  },
  // A declared order is read with its bout, as a line-up: the draft team Tournament's is hidden (0301).
  {
    table: 'match_orders',
    key: 'id',
    visible: ['0de00000-0000-4000-8000-00000000000a'],
    hidden: ['0de00000-0000-4000-8000-00000000000c'],
  },
  // A Match weapon is read with its bout, as an order: the draft team Tournament's is hidden. The
  // call, its links and its rolls are closed, the public one's too (0325).
  {
    table: 'match_weapons',
    key: 'id',
    visible: ['a4e00000-0000-4000-8000-00000000000a'],
    hidden: ['a4e00000-0000-4000-8000-00000000000c'],
  },
  {
    table: 'armoury_calls',
    key: 'id',
    visible: [],
    hidden: ['a4c00000-0000-4000-8000-00000000000a', 'a4c00000-0000-4000-8000-00000000000c'],
  },
  {
    table: 'armoury_call_matches',
    key: 'call_id',
    visible: [],
    hidden: ['a4c00000-0000-4000-8000-00000000000a', 'a4c00000-0000-4000-8000-00000000000c'],
  },
  {
    table: 'armoury_rolls',
    key: 'id',
    visible: [],
    hidden: ['a4d00000-0000-4000-8000-00000000000a', 'a4d00000-0000-4000-8000-00000000000c'],
  },
  {
    // A bout's copy of its rules is read with its Tournament (0229).
    table: 'match_rules',
    key: 'id',
    visible: ['ad000000-0000-4000-8000-00000000000a'],
    hidden: ['ad000000-0000-4000-8000-00000000000b', 'ad000000-0000-4000-8000-00000000000c'],
  },
  {
    table: 'organization_members',
    key: 'user_id',
    visible: [],
    hidden: ['11111111-1111-4111-8111-111111111111'],
  },
  {
    table: 'platform_roles',
    key: 'user_id',
    visible: [],
    hidden: ['22222222-2222-4222-8222-222222222222'],
  },
  // FightBook (0263): deny-all, read and written by the API only.
  {
    table: 'spar_requests',
    key: 'id',
    visible: [],
    hidden: ['5b000000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'spar_private_notes',
    key: 'id',
    visible: [],
    hidden: ['5c000000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'fightbook_blocks',
    key: 'id',
    visible: [],
    hidden: ['5d000000-0000-4000-8000-00000000000a'],
  },
  // FightBook after the spar (0267): deny-all too.
  {
    table: 'spar_thanks',
    key: 'id',
    visible: [],
    hidden: ['5e000000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'spar_anonymous_reviews',
    key: 'id',
    visible: [],
    hidden: ['5f000000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'fightbook_favourites',
    key: 'id',
    visible: [],
    hidden: ['5a000000-0000-4000-8000-00000000000a'],
  },
  // FightBook safety flags (0269): deny-all; the flagged fighter never reads one.
  {
    table: 'spar_flags',
    key: 'id',
    visible: [],
    hidden: ['5f100000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'spar_flag_admin',
    key: 'flag_id',
    visible: [],
    hidden: ['5f100000-0000-4000-8000-00000000000a'],
  },
  // FightBook floor tools (0270): deny-all; presence and codes are read by the API only.
  {
    table: 'fightbook_free_now',
    key: 'id',
    visible: [],
    hidden: ['5f200000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'spar_open_calls',
    key: 'id',
    visible: [],
    hidden: ['5f300000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'spar_open_call_answers',
    key: 'id',
    visible: [],
    hidden: ['5f400000-0000-4000-8000-00000000000a'],
  },
  {
    table: 'fightbook_qr_codes',
    key: 'id',
    visible: [],
    hidden: ['5f500000-0000-4000-8000-00000000000a'],
  },
  // FightBook daily limit (0271): deny-all; only its owner (through the API) and fightbook_ask read it.
  {
    table: 'fightbook_daily_limits',
    key: 'id',
    visible: [],
    hidden: ['5f600000-0000-4000-8000-00000000000a'],
  },
];

/** Columns neither public role may read, even on a row its policy shows: the grant is per column (0205). */
export const PRIVATE_COLUMNS = [
  // Who recorded a score correction (0376).
  { table: 'match_score_corrections', column: 'by_user_id' },
  { table: 'match_score_corrections', column: 'staff_account_id' },
  // The reasons an organiser confirmed over (W1): "attends a Workshop" names a private enrolment.
  { table: 'referee_assignments', column: 'conflicts_jsonb' },
  // Who was in a Workshop's room, and when (0259, ruling 548): personal data, like the arrivals.
  { table: 'workshop_enrollments', column: 'checked_in_at' },
  { table: 'workshop_enrollments', column: 'check_in_source' },
  // What a Workshop says about its instructor (0260, ruling 565): the public sees it through the
  // app, which hides draft and test Events; the row policy reads the Workshop's status only.
  { table: 'workshop_instructors', column: 'bio' },
  { table: 'workshop_instructors', column: 'affiliation' },
  { table: 'workshop_instructors', column: 'photo_url' },
];

/**
 * Tables only the API writes: no write grant for either public role, so a direct write through
 * PostgREST fails loudly rather than touching no row in silence. Each names a seeded row, and each
 * is refused INSERT, UPDATE and DELETE. Since 0247 no table takes a web write at all; check 20
 * reads that over the whole catalogue, and these entries prove it on a seeded row.
 */
export const API_ONLY_WRITES = [
  // Every door that writes a referee asks the one checker and the lock (ADR-016, ADR-019).
  { table: 'referee_assignments', key: 'id', row: '4a000000-0000-4000-8000-00000000002a' },
  // Past the API's permission checks, link review and scoring engine (0216): a League, its roles,
  // its links, and the results and standings only the recompute writes.
  { table: 'leagues', key: 'id', row: '1eaa0000-0000-4000-8000-00000000000a' },
  { table: 'league_organization_roles', key: 'id', row: '1eab0000-0000-4000-8000-00000000000a' },
  { table: 'league_user_roles', key: 'id', row: '1eac0000-0000-4000-8000-00000000000a' },
  { table: 'league_tournament_links', key: 'id', row: '1ead0000-0000-4000-8000-00000000000a' },
  { table: 'league_tournament_results', key: 'id', row: '1eae0000-0000-4000-8000-00000000000a' },
  { table: 'league_rankings', key: 'id', row: '1eaf0000-0000-4000-8000-00000000000a' },
  // A fighter's medals, past the API's year and rank checks (0223).
  { table: 'fighter_manual_medals', key: 'id', row: 'ed000000-0000-4000-8000-00000000000a' },
  // A club scoring ruleset and its snapshots, past the edit guard and the review of sharing (0225).
  { table: 'custom_rulesets', key: 'id', row: 'c5000000-0000-4000-8000-00000000000a' },
  { table: 'custom_ruleset_versions', key: 'id', row: 'c5100000-0000-4000-8000-00000000000a' },
  // A penalty ruleset, its entries and its snapshots, past the edit guard of one in use (0226).
  { table: 'penalty_rulesets', key: 'id', row: 'fe000000-0000-4000-8000-00000000000a' },
  { table: 'penalty_ruleset_entries', key: 'id', row: 'fe100000-0000-4000-8000-00000000000a' },
  { table: 'penalty_ruleset_versions', key: 'id', row: 'fe200000-0000-4000-8000-00000000000a' },
  // The record of an audited re-pin: one writer, the API (0227).
  { table: 'tournament_ruleset_repins', key: 'id', row: '7e900000-0000-4000-8000-00000000000a' },
  // A bout's copy of its rules: written by the API's stamp only, and never changed (0229).
  { table: 'match_rules', key: 'id', row: 'ad000000-0000-4000-8000-00000000000a' },
  // A Tournament, past the audited re-pin, the lock on its rules and the edit guards (0233).
  { table: 'tournaments', key: 'id', row: '77777777-0000-4000-8000-00000000000a' },
  // An Event and a club, past the recorded-results check, the deletion request, the HQ guard and
  // the audit line (0237, rulings 93 and 95; their inserts and updates, 0247).
  { table: 'events', key: 'id', row: 'eeeeeeee-0000-4000-8000-00000000000a' },
  { table: 'organizations', key: 'id', row: 'aaaaaaaa-0000-4000-8000-000000000001' },
  // A Match and what is recorded on it, past the lock, the frozen results and the engine (0238,
  // ruling 96).
  { table: 'matches', key: 'id', row: 'dddddddd-0000-4000-8000-00000000000a' },
  { table: 'exchanges', key: 'id', row: 'ec000000-0000-4000-8000-00000000000a' },
  { table: 'match_events', key: 'id', row: 'e7000000-0000-4000-8000-00000000000a' },
  { table: 'match_penalties', key: 'id', row: 'ca000000-0000-4000-8000-00000000000a' },
  { table: 'match_forfeits', key: 'id', row: 'f0f00000-0000-4000-8000-00000000000a' },
  // A protest, past the lock, the frozen results and the reset rule (0276).
  { table: 'match_protests', key: 'id', row: 'b7000000-0000-4000-8000-00000000000a' },
  { table: 'match_score_corrections', key: 'id', row: CORRECTION },
  // A change of who is on, past the lock, the frozen results, the reset rule and "later tap wins" (0296).
  { table: 'match_lineups', key: 'id', row: '11e00000-0000-4000-8000-00000000000a' },
  // A team bout's declared orders, past the lock, the frozen results and the first pair (0301).
  { table: 'match_orders', key: 'id', row: '0de00000-0000-4000-8000-00000000000a' },
  // An Armoury call, its link, a roll and a Match weapon: written by the two functions only (0325).
  { table: 'armoury_calls', key: 'id', row: 'a4c00000-0000-4000-8000-00000000000a' },
  { table: 'armoury_call_matches', key: 'call_id', row: 'a4c00000-0000-4000-8000-00000000000a' },
  { table: 'armoury_rolls', key: 'id', row: 'a4d00000-0000-4000-8000-00000000000a' },
  { table: 'match_weapons', key: 'id', row: 'a4e00000-0000-4000-8000-00000000000a' },
  // A phase and a Registration, whose delete takes Match rows by cascade (0238, rulings 99 and
  // 100; their inserts and updates, 0247).
  { table: 'phases', key: 'id', row: '99999999-0000-4000-8000-00000000000a' },
  { table: 'registrations', key: 'id', row: 'cccccccc-0000-4000-8000-00000000000a' },
  // A team and its slot, past the API's checks of a team's seats (0281).
  { table: 'teams', key: 'id', row: '7ea00000-0000-4000-8000-00000000000a' },
  { table: 'team_slots', key: 'id', row: '75100000-0000-4000-8000-00000000000a' },
  // A frozen rating and an acceptance, past the API's composition check (0304).
  { table: 'team_member_ratings', key: 'id', row: '7e700000-0000-4000-8000-00000000000a' },
  { table: 'team_rule_exceptions', key: 'id', row: '7e800000-0000-4000-8000-00000000000a' },
  // What a check did to a referee duty, which the messages are read from (0312).
  { table: 'referee_duty_changes', key: 'id', row: 'dc400000-0000-4000-8000-00000000000a' },
  // A change of the plan, whose rows an Undo writes back (0357).
  { table: 'schedule_changes', key: 'id', row: '5c400000-0000-4000-8000-00000000000a' },
  // An answer about level Fighters, which gives a bracket seat or a medal (0359).
  { table: 'level_picks', key: 'id', row: '1e7e0000-0000-4000-8000-00000000000a' },
  // A name that entered a bout, which takes a referee off a duty (0311).
  { table: 'bout_name_arrivals', key: 'id', row: 'a4400000-0000-4000-8000-00000000000a' },
];
/** The seeded organisation admin of the probe club (rls-probe-seed.sql). */
export const ORG_ADMIN = '11111111-1111-4111-8111-111111111111';
