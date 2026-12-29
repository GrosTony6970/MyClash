/**
 * The header summary of a bout: names, clubs, a team side's colour and logo, Pool,
 * round code, piste, referees, and the state of its rounds.
 *
 * ONE builder for one bout and for many. `GET /matches/:id/summary` asks it for
 * one id; the pad's read of a whole piste asks it for every bout of the piste
 * (`GET /staff/lices/:liceId/bouts`). It was eight single-row reads per bout;
 * sixty bouts through that would be about five hundred reads. Here each table is
 * read once per group of ids, whatever the number of bouts.
 *
 * Plain functions over the database client, with no Nest provider: the staff
 * module calls this too and does not import the matches module.
 */

import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { bracketToken } from '@myclash/types';
import { seatWeaponsField } from '@myclash/types/seat-weapons';
import { sideKey } from '@myclash/types/side-key';
import { getEffectiveBestOf, normalizeMatchFormatConfig } from '@myclash/rulesets';
import type { Ruleset } from '@myclash/rulesets';
import { asRow, boutEngineOf } from './bout-rules';
import type { RulesetResolver } from './ruleset-resolver.service';
import { scoredMatchFormat } from './scored-match-format';
import { summaryEventOf } from './summary-event';
import { summaryPhaseOf } from './summary-phase';
import { summaryTeams, teamLinksOf, type SummaryTeams } from './summary-teams';
import { buildRoundCode, bracketCodeConfig } from './round-code.helper';
import { fetchRefereeAssignmentIndex } from './referee-assignment-index';
import {
  refereeNamesOnly,
  resolveMatchReferees,
  type RefereeAssignmentRow,
} from './resolve-match-referees';

type Row = Record<string, unknown>;

/**
 * The bout's Tournament: its name, weapon and page, the blind line-up switch (slice 5), its
 * weapon per number (slice 7c, a label only), and which bouts can be presented (ruling 1823): none once
 * the Event is over.
 */
export const SUMMARY_TOURNAMENT_SELECT =
  'id, weapon, name, slug, scoring_config_json, blind_line_up, seat_weapons, armoury, presentation_from, events(status)';

/** The view names a team side by its team, with its colour and no club (0284). */
const VIEW_SELECT =
  'match_id, match_number_label, status, pool_id, pool_name, bracket_round, swiss_round, red_name, blue_name, red_club, blue_club, tournament_id, event_id, phase_id, phase_type, red_team_color, blue_team_color, red_registration_id, blue_registration_id, red_team_id, blue_team_id';

/**
 * `lice_id` is on the bout's row, not on the view; so is its copy of its rules (its format), and
 * so are its sides, whose team logos the view does not carry, its lock, and its place in the
 * bracket (the position tells the bronze bout from the final).
 */
export const ROUND_SELECT =
  'id, lice_id, locked_at, red_registration_id, blue_registration_id, red_team_id, blue_team_id, current_round, ' +
  'red_round_wins, blue_round_wins, rounds_json, awaiting_round_advance, ' +
  'match_rules(ruleset_code, ruleset_version, ruleset_config), bracket_slots(round, position), ' +
  'red_team:teams!matches_red_team_id_fkey(logo_url, slug), blue_team:teams!matches_blue_team_id_fkey(logo_url, slug)';

/** Ids per read: a longer `in.(…)` list makes an address some proxies refuse. */
const IDS_PER_READ = 100;
const logger = new Logger('MatchSummaries');

interface ViewRow {
  match_id: string;
  match_number_label: string | null;
  status: string;
  pool_id: string | null;
  pool_name: string | null;
  bracket_round: number | null;
  swiss_round: number | null;
  red_name: string | null;
  blue_name: string | null;
  red_club: string | null;
  blue_club: string | null;
  tournament_id: string;
  event_id: string;
  phase_id: string | null;
  phase_type: string | null;
  /** The team's colour name on a team side; null on a Fighter's side. */
  red_team_color: string | null;
  blue_team_color: string | null;
  red_registration_id: string | null;
  blue_registration_id: string | null;
  red_team_id: string | null;
  blue_team_id: string | null;
}

/** What the other tables say, keyed by their id. */
interface SummaryContext {
  tournaments: Map<string, Row>;
  phases: Map<string, Row>;
  pools: Map<string, Row>;
  events: Map<string, Row>;
  bouts: Map<string, Row>;
  lices: Map<string, Row>;
  referees: Map<string, RefereeAssignmentRow[]>;
  /** The ruleset each bout's copy names, by bout id: none for a bout whose ruleset is not read. */
  rulesets: Map<string, Ruleset>;
}

/** The teams are there only when the read asked for them (`withTeams`). */
export type MatchSummary = ReturnType<typeof summaryOf> & Partial<SummaryTeams>;

/**
 * The rows of `table` whose `column` is one of `ids`, by `key`.
 *
 * A read that fails throws: a summary built without its Tournament would name
 * no weapon and no rounds, and the tablet would keep that as the bout.
 */
async function rowsById(
  db: SupabaseClient,
  read: { table: string; select: string; column: string; key: string },
  ids: Iterable<string | null | undefined>,
): Promise<Map<string, Row>> {
  const wanted = [...new Set([...ids].filter((id): id is string => Boolean(id)))];
  const found = new Map<string, Row>();
  for (let from = 0; from < wanted.length; from += IDS_PER_READ) {
    const { data, error } = await db
      .from(read.table)
      .select(read.select)
      .in(read.column, wanted.slice(from, from + IDS_PER_READ));
    if (error) throw new Error(`${read.table}: ${error.message}`);
    for (const row of (data ?? []) as unknown as Row[]) found.set(row[read.key] as string, row);
  }
  return found;
}

const byId = (table: string, select: string) => ({ table, select, column: 'id', key: 'id' });

async function contextOf(
  db: SupabaseClient,
  views: ViewRow[],
  resolver: RulesetResolver | null,
): Promise<SummaryContext> {
  const bouts = await rowsById(
    db,
    byId('matches', ROUND_SELECT),
    views.map((row) => row.match_id),
  );
  const rulesets = new Map<string, Ruleset>();
  for (const [id, bout] of bouts) {
    const ruleset = resolver && (await shownRulesetOf(id, bout, resolver));
    if (ruleset) rulesets.set(id, ruleset);
  }
  const eventIds = [...new Set(views.map((row) => row.event_id))];
  const referees = new Map<string, RefereeAssignmentRow[]>();
  for (const eventId of eventIds) {
    referees.set(eventId, await fetchRefereeAssignmentIndex(db, eventId));
  }
  return {
    bouts,
    rulesets,
    referees,
    tournaments: await rowsById(
      db,
      byId('tournaments', SUMMARY_TOURNAMENT_SELECT),
      views.map((row) => row.tournament_id),
    ),
    // Only a bracket bout needs its phase: the size turns a round number into
    // R16 / QF / SF / F, and the double-elimination split names the finals.
    phases: await rowsById(
      db,
      byId('phases', 'id, config_json'),
      views.map((row) => (row.bracket_round !== null ? row.phase_id : null)),
    ),
    pools: await rowsById(
      db,
      byId('pools', 'id, sort_order'),
      views.map((row) => row.pool_id),
    ),
    events: await rowsById(db, byId('events', 'id, name, timezone, status'), eventIds),
    lices: await rowsById(
      db,
      byId('lices', 'id, name'),
      [...bouts.values()].map((bout) => bout['lice_id'] as string | null),
    ),
  };
}

const PHASE_TYPES = ['pool', 'single_elim', 'double_elim', 'swiss'] as const;

function bestOfFor(row: ViewRow, matchFormat: ReturnType<typeof normalizeMatchFormatConfig>) {
  const phaseType = PHASE_TYPES.find((type) => type === row.phase_type);
  return getEffectiveBestOf({ phaseType, matchNumberLabel: row.match_number_label }, matchFormat);
}

/** The round code and the round's own token, from the same inputs, so they cannot disagree. */
function roundOf(row: ViewRow, context: SummaryContext, tournament: Row | undefined) {
  const cfg = row.phase_id
    ? (context.phases.get(row.phase_id)?.['config_json'] as Row | null | undefined)
    : undefined;
  const size = cfg?.['bracketSize'] ?? cfg?.['mainBracketSize'];
  const bracketSize = typeof size === 'number' ? size : null;
  // Only the split: `bracketCodeConfig` also answers a size, and it does not
  // read `mainBracketSize`.
  const { wbRounds, lbRounds } = bracketCodeConfig(cfg);
  const sortOrder = row.pool_id ? context.pools.get(row.pool_id)?.['sort_order'] : undefined;
  const roundCode = buildRoundCode({
    weapon: (tournament?.['weapon'] as string | null | undefined) ?? null,
    tournamentName: (tournament?.['name'] as string | null | undefined) ?? null,
    poolNumber: typeof sortOrder === 'number' ? sortOrder + 1 : null,
    bracketRound: row.bracket_round,
    swissRound: row.swiss_round,
    bracketSize,
    wbRounds,
    lbRounds,
    matchNumberLabel: row.match_number_label,
    roundNumber: null,
  });
  const roundToken =
    row.swiss_round !== null && row.swiss_round !== undefined
      ? `S${row.swiss_round}`
      : bracketToken({ bracketRound: row.bracket_round, bracketSize, wbRounds, lbRounds });
  return { roundCode, roundToken };
}

function summaryOf(row: ViewRow, context: SummaryContext) {
  const tournament = context.tournaments.get(row.tournament_id);
  const weapon = (tournament?.['weapon'] as string | null | undefined) ?? null;
  const bout = context.bouts.get(row.match_id);
  // The format the bout is fought under: its copy's, not its Tournament's of now (ruling E: the
  // public bout page shows the bout's copy).
  const matchFormat = boutMatchFormat(row.match_id, bout, context.rulesets.get(row.match_id));
  const liceId = (bout?.['lice_id'] as string | null | undefined) ?? null;
  // A public field, joined into a sentence by the public match page: names
  // only, each once, whatever the number of roles a person holds.
  const referees = refereeNamesOnly(
    resolveMatchReferees(context.referees.get(row.event_id) ?? [], {
      matchId: row.match_id,
      poolId: row.pool_id,
      liceId,
    }),
  );
  return {
    matchLabel: row.match_number_label ?? '',
    ...roundOf(row, context, tournament),
    status: row.status,
    poolName: row.pool_name ?? '',
    tournamentName: (tournament?.['name'] as string | null | undefined) ?? '',
    liceName: (liceId ? (context.lices.get(liceId)?.['name'] as string | null) : null) ?? '',
    // Whose names these are, from the row that holds the names: a page tells an old summary by it.
    redSideId: sideKey(row.red_registration_id, row.red_team_id),
    blueSideId: sideKey(row.blue_registration_id, row.blue_team_id),
    redName: row.red_name ?? '',
    redClub: row.red_club ?? null,
    blueName: row.blue_name ?? '',
    blueClub: row.blue_club ?? null,
    ...teamLooksOf(row, bout, tournament),
    ...summaryEventOf(context.events.get(row.event_id)),
    referees,
    weapon: weapon ?? '',
    // For the pad opened straight on a bout: which scoring config to read, and
    // the phase-specific behaviour.
    tournamentId: row.tournament_id,
    ...summaryPhaseOf(row, context),
    // What a page needs to draw a score: the cap, the direction, the doubles
    // limit; and the organiser's side colours.
    matchFormat,
    scoringConfig: tournament?.['scoring_config_json'] ?? null,
    // The rounds. bestOf is 1 for a Tournament with no format, so the
    // scoreboard hides the round counter by default.
    bestOf: matchFormat ? bestOfFor(row, matchFormat) : 1,
    ...roundStateOf(bout),
  };
}

/**
 * A bout's match format, from its copy of its rules, or null when it does not read. Every write
 * checks it, so only a hand edit or a schema change gets here; one such Tournament threw out of
 * the whole list (a piste's bouts, the referee assignments, the match lists). Its bouts now say
 * "no format", and the log names the bout. A bout with no copy (a fault: every bout holds one)
 * says the same, logged; one deleted since the list was read too, not logged (an ordinary race,
 * the piste read polls). The public bout page and the TV draw the default for none.
 *
 * With its `ruleset`, it is the format the bout is scored with (`scoredMatchFormat`): a ruleset
 * with no venues or no doubles ceiling (Points cap) shows points and no ceiling, as it scores.
 * Without (its ruleset was not read, `shownRulesetOf` logs why), it is the copy as stored.
 */
export function boutMatchFormat(
  matchId: string,
  bout: Row | undefined,
  ruleset: Ruleset | undefined,
): ReturnType<typeof normalizeMatchFormatConfig> | null {
  if (!bout) return null; // deleted since the list was read: the list drops it next read
  const copy = asRow(bout['match_rules']);
  if (!copy) {
    logger.error(`Bout ${matchId} holds no copy of its rules`);
    return null;
  }
  try {
    const config = asRow(copy['ruleset_config']);
    if (ruleset) return scoredMatchFormat(config, ruleset);
    return normalizeMatchFormatConfig(config?.['matchFormat'] ?? {});
  } catch (err) {
    logger.error(`Bout ${matchId} has a match format that does not read`, err);
    return null;
  }
}

/**
 * A team side's colour chip and logo (call 6): the colour from the view, the logo from the bout's
 * team embed. A Fighter's side has neither. And the slugs of a team's page (`teamLinksOf`), and
 * the Tournament's blind line-up switch (slice 5): off when the Tournament says nothing. And its
 * weapon per number, `seatWeapons`, only when the list holds a label (slice 7c, Call 66).
 */
function teamLooksOf(row: ViewRow, bout: Row | undefined, tournament: Row | undefined) {
  return {
    redColour: row.red_team_color ?? null,
    blueColour: row.blue_team_color ?? null,
    redLogoUrl: teamLogoOf(bout, 'red_team'),
    blueLogoUrl: teamLogoOf(bout, 'blue_team'),
    ...teamLinksOf(bout, tournament),
    blindLineUp: tournament?.['blind_line_up'] === true,
    ...seatWeaponsField(tournament?.['seat_weapons']),
  };
}

function teamLogoOf(bout: Row | undefined, side: 'red_team' | 'blue_team'): string | null {
  return (asRow(bout?.[side])?.['logo_url'] as string | null | undefined) ?? null;
}

/**
 * The ruleset a bout's copy names, so its format is shown as it is scored. None, and a warning,
 * for a copy that names none or a ruleset that does not resolve or is not read: the format is
 * then shown as stored, which a bout on a ruleset that strips nothing shows the same.
 */
export async function shownRulesetOf(
  matchId: string,
  bout: Row,
  rulesets: RulesetResolver,
): Promise<Ruleset | undefined> {
  try {
    const { code, version } = boutEngineOf(bout);
    const ruleset = await rulesets.resolve(code, version);
    if (ruleset) return ruleset;
    logger.warn(`Bout ${matchId}: ${code}@${version} does not resolve`);
  } catch (err) {
    logger.warn(`Bout ${matchId}: its ruleset was not read: ${String(err)}`);
  }
  return undefined;
}

/** Where the bout stands in its rounds, from its own row. */
function roundStateOf(bout: Row | undefined) {
  return {
    currentRound: (bout?.['current_round'] as number | null | undefined) ?? 1,
    redRoundWins: (bout?.['red_round_wins'] as number | null | undefined) ?? 0,
    blueRoundWins: (bout?.['blue_round_wins'] as number | null | undefined) ?? 0,
    roundsJson: Array.isArray(bout?.['rounds_json']) ? (bout?.['rounds_json'] as unknown[]) : null,
    awaitingRoundAdvance: (bout?.['awaiting_round_advance'] as boolean | null | undefined) ?? false,
  };
}

/**
 * The summary of each bout of `matchIds` that the view holds, by bout id. A bout
 * the view does not hold has no entry: the caller says what that means.
 *
 * `rulesets` gives each bout its format as it is scored (`boutMatchFormat`). Null for a caller
 * that reads no format (a bout's name), or one wired without a resolver: the format is then the
 * copy as stored.
 *
 * `withTeams` lays both teams and their members over each summary (`summaryTeams`): for the reads of
 * a bout and of a piste. A caller that names bouts only reads no roster.
 */
export async function matchSummaries(
  db: SupabaseClient,
  matchIds: string[],
  rulesets: RulesetResolver | null,
  { withTeams = false }: { withTeams?: boolean } = {},
): Promise<Map<string, MatchSummary>> {
  const views = [
    ...(
      await rowsById(
        db,
        {
          table: 'vw_tournament_query_matches',
          select: VIEW_SELECT,
          column: 'match_id',
          key: 'match_id',
        },
        matchIds,
      )
    ).values(),
  ] as unknown as ViewRow[];
  const context = await contextOf(db, views, rulesets);
  const asked = views.map(({ match_id, tournament_id }) => ({
    matchId: match_id,
    tournamentId: tournament_id,
    row: context.bouts.get(match_id),
    armoury: (context.tournaments.get(tournament_id)?.['armoury'] ?? null) !== null,
  }));
  const teams = withTeams ? await summaryTeams(db, asked) : null;
  return new Map(
    views.map((row) => [row.match_id, { ...summaryOf(row, context), ...teams?.get(row.match_id) }]),
  );
}
