import type { MessageTree } from '../../message-tree.js';

/**
 * The answers of the organiser's "ask about this Tournament" panel and of Claude's organiser
 * tools (rulings 1138, 1140): titles, column labels, cell words, notes and the check of a tool
 * call. The API writes them in the screen's language; Claude gets the English. No browser reads
 * this namespace, so it is in no surface.
 *
 * `t()` has no plurals: a sentence with a count reads right for any count.
 */
export const queryAnswers = {
  title: {
    matchingFighters: 'Matching fighters',
    statsFor: 'Stats for {name}',
    matchingMatches: 'Matching matches',
    poolStandings: 'Pool standings',
    liceStatus: 'Piste status',
    // One title per metric: a metric's title is not its column label ("matches played").
    topByWins: 'Top fighters by wins',
    topByWinRate: 'Top fighters by win rate',
    topByDoublesRate: 'Top fighters by doubles rate',
    topByAfterblowRate: 'Top fighters by afterblow rate',
    topByMatchesPlayed: 'Top fighters by matches played',
    // A team Tournament's (ruling 1110): the team is the entrant.
    matchingTeams: 'Matching teams',
    topTeamsByWins: 'Top teams by wins',
    topTeamsByWinRate: 'Top teams by win rate',
    topTeamsByDoublesRate: 'Top teams by doubles rate',
    topTeamsByAfterblowRate: 'Top teams by afterblow rate',
    topTeamsByMatchesPlayed: 'Top teams by matches played',
    membersMatching: 'Team members matching "{text}"',
    judgeStatsFor: 'Judge stats for {name}',
    clubComparison: 'Club comparison',
    bracketStatus: 'Bracket status',
    tournamentSummary: 'Tournament summary',
    poolCompletion: 'Pool completion estimate',
    scheduleStatus: 'Tournament schedule status',
    laggingPools: 'Pools running behind',
    noResults: 'No results',
    // One title per noun: French agrees the verb with it.
    severalFighters: 'Several fighters match "{text}"',
    severalReferees: 'Several referees match "{text}"',
    severalTeams: 'Several teams match "{text}"',
  },
  // The note of an answer with no row.
  empty: {
    fighters: 'No matching fighters',
    fighterMatches: 'No matches found for this fighter',
    matches: 'No matching matches',
    pools: 'No pool matches found',
    lices: 'No pistes have scheduled matches',
    ranking: 'No fighters match the ranking criteria',
    judge: 'No judge assignments found',
    clubs: 'No matching clubs found',
    bracket: 'No bracket matches found',
    activePools: 'No active pool matches found',
    schedule: 'No planned schedule is configured for this tournament',
    lagging: 'No pools are currently above the lag threshold',
    teams: 'No matching teams',
    teamRanking: 'No teams match the ranking criteria',
  },
  note: {
    minMatches: 'Matches required to be ranked: {n} at least',
    fewCompleted:
      'Estimate based on fewer than 3 completed matches - accuracy improves after ~5 matches',
    averageOver: 'Average match duration over the last completed matches, at most 30',
    askPrecise: 'Ask again with a more precise name.',
    // A team Match gives no personal stats: a member leads to her team (ruling 1110).
    noPersonalStats:
      '{name} fights for {team}: a team match gives no personal stats. Ask about the team.',
    memberMatches: "{name} fights for {team}: these are the team's matches.",
    // Several members answer to the name: one note for all of them, the answer lists who and where.
    noPersonalStatsSeveral:
      'These people fight for a team: a team match gives no personal stats. Ask about one team.',
    membersMatches: "Several members of {team} match this name: these are the team's matches.",
    teamNoClub: 'In a team tournament a team has no club or country: ask about the teams.',
    // find_fighters shows fewer rows than it found. The noun follows {total}, which is 2 or more.
    cutFighters: 'The list is cut: {shown} of {total} fighters.',
    cutTeams: 'The list is cut: {shown} of {total} rows. Matching teams in all: {teams}.',
    // The cut falls inside the last team listed.
    cutLastTeam: '{team} is not complete in this list.',
    askMore: 'Ask for more ({most} at most), or with a more precise name.',
    // find_matches shows fewer rows than it found. The noun follows {total}, which is 2 or more.
    cutMatches: 'The list is cut: {shown} of {total} matches.',
    askMoreMatches: 'Ask for more ({most} at most), or for one pool, piste, status or name.',
    askPreciseMatches: 'Ask again for one pool, piste, status or name.',
  },
  // A table's column, a card's line, an item's or a metric's label.
  column: {
    match: 'Match',
    pool: 'Pool',
    pools: 'Pools',
    lice: 'Piste',
    fighter: 'Fighter',
    fighters: 'Fighters',
    team: 'Team',
    teams: 'Teams',
    member: 'Member',
    // A member's place on her team: her Seat or Reserve, and Captain.
    place: 'Place',
    club: 'Club',
    status: 'Status',
    scheduled: 'Scheduled',
    rank: 'Rank',
    round: 'Round',
    winner: 'Winner',
    currentMatch: 'Current match',
    queue: 'Queue',
    schedule: 'Schedule',
    matches: 'Matches',
    wins: 'Wins',
    losses: 'Losses',
    doubles: 'Doubles',
    afterblows: 'Afterblows',
    winRate: 'Win rate',
    doublesRate: 'Doubles rate',
    afterblowRate: 'Afterblow rate',
    assignments: 'Assignments',
    completedMatches: 'Completed matches',
    completed: 'Completed',
    remaining: 'Remaining',
    averageDuration: 'Average duration',
    projectedFinish: 'Projected finish',
    programmeBlocks: 'Programme blocks',
    matchesCompleted: 'Matches completed',
    matchesRemaining: 'Matches remaining',
    averageMatchDuration: 'Average match duration',
    weapon: 'Weapon',
    lag: 'Lag',
    referees: 'Referees',
  },
  // The words inside a cell.
  cell: {
    toBeDecided: 'TBD',
    versus: '{red} vs {blue}',
    percent: '{n}%',
    complete: 'Complete',
    inProgress: 'In progress',
    notAvailable: 'n/a',
    duration: '{minutes}m {seconds}s',
    lag: '+{n} min',
    noSchedule: 'no schedule',
    onTime: 'on time',
    behind: 'behind {n} min',
    ahead: 'ahead {n} min',
    unknownClub: 'Unknown',
    pool: 'Pool',
    referee: 'referee',
    // The screen says Seat, never Slot. `{place}` is the Seat or the Reserve of the Captain.
    seat: 'Seat {n}',
    reserve: 'Reserve',
    captain: '{place} · Captain',
    // A team out of the Tournament stays listed, marked (rulings 1337, 1343). French: « une équipe ».
    teamOut: '{team} ({status})',
    teamWithdrawn: 'withdrawn',
    teamDisqualified: 'disqualified',
  },
  // Why a tool call is refused before it runs. `{known}` lists the values the Tournament has.
  check: {
    unknownTool: 'Unknown tool: {name}',
    unknownWeapon: 'Unknown weapon: "{value}". Known weapons: {known}.',
    unknownPool: 'Unknown pool: "{value}". Known pools: {known}.',
    unknownLice: 'Unknown piste: "{value}". Known pistes: {known}.',
    unknownDivision: 'Unknown division: "{value}". Known divisions: {known}.',
    metricRequired: 'Ranking metric is required',
    fighterRequired: 'fighter is required',
    judgeRequired: 'judge is required',
    poolOrWeapon: 'Choose a pool or weapon for standings',
    weaponRequired: 'weapon is required for bracket status',
  },
  clarification: 'Please specify the pool, piste, fighter, or weapon.',
} as const satisfies MessageTree;
