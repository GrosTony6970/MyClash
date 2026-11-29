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
    liceStatus: 'Lice status',
    // One title per metric: a metric's title is not its column label ("matches played").
    topByWins: 'Top fighters by wins',
    topByWinRate: 'Top fighters by win rate',
    topByDoublesRate: 'Top fighters by doubles rate',
    topByAfterblowRate: 'Top fighters by afterblow rate',
    topByMatchesPlayed: 'Top fighters by matches played',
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
  },
  // The note of an answer with no row.
  empty: {
    fighters: 'No matching fighters',
    fighterMatches: 'No matches found for this fighter',
    matches: 'No matching matches',
    pools: 'No pool matches found',
    lices: 'No lices have scheduled matches',
    ranking: 'No fighters match the ranking criteria',
    judge: 'No judge assignments found',
    clubs: 'No matching clubs found',
    bracket: 'No bracket matches found',
    activePools: 'No active pool matches found',
    schedule: 'No planned schedule is configured for this tournament',
    lagging: 'No pools are currently above the lag threshold',
  },
  note: {
    minMatches: 'Min {n} matches required for ranking eligibility',
    fewCompleted:
      'Estimate based on fewer than 3 completed matches - accuracy improves after ~5 matches',
    averageOver: 'Average match duration computed over the last 30 completed matches',
    askPrecise: 'Ask again with a more precise name',
  },
  // A table's column, a card's line, an item's or a metric's label.
  column: {
    match: 'Match',
    pool: 'Pool',
    pools: 'Pools',
    lice: 'Lice',
    fighter: 'Fighter',
    fighters: 'Fighters',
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
  },
  // Why a tool call is refused before it runs. `{known}` lists the values the Tournament has.
  check: {
    unknownTool: 'Unknown tool: {name}',
    unknownWeapon: 'Unknown weapon: "{value}". Known weapons: {known}.',
    unknownPool: 'Unknown pool: "{value}". Known pools: {known}.',
    unknownLice: 'Unknown lice: "{value}". Known lice: {known}.',
    unknownDivision: 'Unknown division: "{value}". Known divisions: {known}.',
    metricRequired: 'Ranking metric is required',
    fighterRequired: 'fighter is required',
    judgeRequired: 'judge is required',
    poolOrWeapon: 'Choose a pool or weapon for standings',
    weaponRequired: 'weapon is required for bracket status',
  },
  clarification: 'Please specify the pool, lice, fighter, or weapon.',
} as const satisfies MessageTree;
