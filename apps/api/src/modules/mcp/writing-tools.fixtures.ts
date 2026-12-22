/**
 * The tools that write, as `mcp.http.writes.test.ts` asks them: each one is named in `WRITING_TOOLS`, and
 * each draft tool in `DRAFT_CALLS` with a call the SDK takes.
 */
export const placements = [{ match: 'LSW-P2-M04', piste: 'Piste 2', start: '2026-12-05 14:30' }];
export const lyonOpen = { name: 'Lyon Open', startDate: '2027-02-13', endDate: '2027-02-14' };

/** Every tool with no `readOnlyHint`, by name. */
export const WRITING_TOOLS = [
  'apply_draft',
  'apply_referee_assignment',
  'draft_auto_assign_referees',
  'draft_bracket',
  'draft_event',
  'draft_event_settings',
  'draft_event_status',
  'draft_match_schedule',
  'draft_people',
  'draft_piste_delete',
  'draft_piste_rename',
  'draft_pistes',
  'draft_pool_crew',
  'draft_pool_round_draw',
  'draft_pool_round_prepare',
  'draft_pools',
  'draft_referee_lock',
  'draft_referee_roster',
  'draft_referee_unlock',
  'draft_registrations',
  'draft_team_back',
  'draft_team_delete',
  'draft_team_draw',
  'draft_team_out',
  'draft_team_ratings_refresh',
  'draft_teams',
  'draft_tournament',
  'draft_tournament_delete',
  'draft_tournament_settings',
  'draft_tournament_status',
  'draft_unregistrations',
  'draft_venue_link',
  'reject_draft',
];

/** A call of each draft tool: it refuses in maintenance, before any other read. */
export const DRAFT_CALLS: [string, object][] = [
  ['draft_tournament', { event: 'fal-2026', name: 'Sabre Open', slug: 'sabre-open' }],
  ['draft_pools', { event: 'fal-2026', tournament: 'longsword-open', poolCount: 4 }],
  ['draft_bracket', { event: 'fal-2026', tournament: 'longsword-open', qualifyCount: 16 }],
  ['draft_pool_round_prepare', { event: 'fal-2026', tournament: 'longsword-open', round: 2 }],
  ['draft_pool_round_draw', { event: 'fal-2026', tournament: 'longsword-open', round: 2 }],
  ['draft_match_schedule', { event: 'fal-2026', tournament: 'longsword-open', placements }],
  ['draft_pistes', { event: 'fal-2026', pistes: [{ name: 'Piste 4' }] }],
  ['draft_piste_rename', { event: 'fal-2026', piste: 'Piste 2', name: 'Finals piste' }],
  ['draft_piste_delete', { event: 'fal-2026', piste: 'Piste 2' }],
  ['draft_venue_link', { event: 'fal-2026', venue: 'Gymnase Jean Moulin' }],
  ['draft_people', { event: 'fal-2026', people: [{ givenName: 'Léa', familyName: 'Martin' }] }],
  ['draft_referee_roster', { event: 'fal-2026', people: [{ name: 'Léa Martin' }] }],
  ['draft_auto_assign_referees', { event: 'fal-2026' }],
  ['draft_referee_lock', { event: 'fal-2026', sendAnyway: true }],
  ['draft_referee_unlock', { event: 'fal-2026' }],
  [
    'draft_pool_crew',
    {
      event: 'fal-2026',
      tournament: 'longsword-open',
      pool: 'Pool 2',
      places: [{ role: 'Table', referee: null }],
    },
  ],
  [
    'draft_registrations',
    { event: 'fal-2026', tournament: 'longsword-open', people: [{ name: 'Léa Martin' }] },
  ],
  [
    'draft_unregistrations',
    { event: 'fal-2026', tournament: 'longsword-open', people: [{ name: 'Léa Martin' }] },
  ],
  [
    'draft_tournament_status',
    { event: 'fal-2026', tournament: 'longsword-open', status: 'published' },
  ],
  [
    'draft_tournament_settings',
    { event: 'fal-2026', tournament: 'longsword-open', maxEntrants: 64 },
  ],
  ['draft_tournament_delete', { event: 'fal-2026', tournament: 'longsword-open' }],
  [
    'draft_teams',
    { event: 'fal-2026', tournament: 'team-open', teams: [{ name: 'Lyon A', seed: 1 }] },
  ],
  ['draft_team_delete', { event: 'fal-2026', tournament: 'team-open', team: 'Lyon A' }],
  ['draft_team_out', { event: 'fal-2026', tournament: 'team-open', team: 'Lyon A' }],
  ['draft_team_ratings_refresh', { event: 'fal-2026', tournament: 'team-open' }],
  ['draft_team_back', { event: 'fal-2026', tournament: 'team-open', team: 'Lyon A' }],
  [
    'draft_team_draw',
    {
      ...{ event: 'fal-2026', tournament: 'team-open', order: 'random', language: 'en' },
      people: [{ name: 'Léa Martin' }, { name: 'Tom Roux' }],
    },
  ],
  ['draft_event', lyonOpen],
  ['draft_event_settings', { event: 'fal-2026', startDate: '2027-02-20' }],
  ['draft_event_status', { event: 'fal-2026', status: 'published' }],
];
