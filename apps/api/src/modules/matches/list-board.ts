import { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PhaseType } from '@myclash/rules';
import { normalizeMatchFormatConfig } from '@myclash/rulesets';
import { boutPlanOf } from '@myclash/types';
import type { ListBoard } from '@myclash/types/screen-board';
import { pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { asRow } from './bout-rules';

/**
 * What a list row of a bout carries for its board (slice 6 plan, calls 36, 37 and 44; correction
 * 17): the round-win columns (a duel bout's duels won), whether its copy runs a series of duels,
 * its current duel and its phase's count of duels (the live pill's "Duel N of M"). The score fields
 * stay the row's: a screen prints `boardOf` or `liveBoardOf` (`@myclash/types/screen-board`).
 * Nothing here is stored (hard rule 1).
 *
 * The flag is the bout's own copy's (`match_rules.ruleset_config`, call 36), never the
 * Tournament's: a bout ended before duels were turned on prints its own board.
 */

/** The round columns of a `matches` read whose select already names `match_number_label`. */
export const LIST_BOARD_ROUNDS = 'red_round_wins, blue_round_wins, current_round';

/** The embed of the bout's copy the flag is read from (`BOUT_RULES` proves the relation). */
export const LIST_BOARD_RULES = 'match_rules(ruleset_config)';

/**
 * Every column a list reader of `matches` adds. `phases(type)` is not in it: a read that embeds
 * `phases(…)` adds `type` inside its own embed (PostgREST refuses two embeds of one relation).
 */
export const LIST_BOARD_COLUMNS = `${LIST_BOARD_ROUNDS}, match_number_label, ${LIST_BOARD_RULES}`;

const logger = new Logger('ListBoard');

const fieldOf = (row: object, key: string): unknown => (row as Record<string, unknown>)[key];

/** The bout's copy's match format, or null (and a log line) when the row holds no copy. */
function formatOf(row: object) {
  const copy = asRow(fieldOf(row, 'match_rules'));
  if (!copy) {
    // A fault: every bout holds a copy (0229, 0230). Its board is printed as a bout of before 6b.
    logger.warn(
      `Bout ${String(fieldOf(row, 'id'))} holds no copy of its rules: listed with no duels`,
    );
    return null;
  }
  return normalizeMatchFormatConfig(asRow(copy['ruleset_config'])?.['matchFormat'] ?? {});
}

/** Does the bout's copy (`match_rules(ruleset_config)` on the row) run a series of duels? */
export function copyHoldsDuels(row: object): boolean {
  return formatOf(row)?.teamDuels !== undefined;
}

const count = (value: unknown, none: number): number => (typeof value === 'number' ? value : none);

/**
 * The board fields of a `matches` row read with `LIST_BOARD_COLUMNS` and `phases(type)`. A bout of
 * no duels sends `duelCount: null`; an individual best-of keeps its round wins, and prints its
 * scores (`boardOf` reads `duels`, never the round wins: the anti-goal).
 */
export function listBoardOf(row: object): ListBoard {
  const format = formatOf(row);
  const board = {
    redRoundWins: count(fieldOf(row, 'red_round_wins'), 0),
    blueRoundWins: count(fieldOf(row, 'blue_round_wins'), 0),
    currentRound: count(fieldOf(row, 'current_round'), 1),
  };
  if (!format?.teamDuels) return { ...board, duels: false, duelCount: null };
  // The plan of every screen (`boutPlanOf`, call 30), so M is the TV's and the bout pages': a row
  // read with no phase counts the most duels (call 45), never the bracket's count. Every list
  // reader embeds `phases(type)` and a bout always has a phase, so it differs on no list today.
  const bout = {
    bestOf: null,
    phaseType: (asRow(fieldOf(row, 'phases'))?.['type'] as PhaseType | undefined) ?? null,
    matchNumberLabel: (fieldOf(row, 'match_number_label') as string | null) ?? null,
  };
  return { ...board, duels: true, duelCount: boutPlanOf(bout, format).rounds };
}

/** The no-bout board of a bracket slot not filled yet. */
export const NO_BOUT_BOARD: ListBoard = {
  redRoundWins: 0,
  blueRoundWins: 0,
  currentRound: 1,
  duels: false,
  duelCount: null,
};

/** The read of the copies of bouts read through a view (the admin Pool tab, correction 23). */
export const COPIES_SELECT = `id, ${LIST_BOARD_RULES}`;

type CopyRow = Record<string, unknown> & { id: string };

/**
 * Each bout's duel flag, by id, for bouts read through `vw_tournament_query_matches`, which holds
 * no copy: a second read of `matches` by the bouts' ids, cut into pieces (`readEveryRowInChunks`),
 * each read page after page. A refused page is a fault (`databaseFailed`), never "no duels".
 */
export async function duelFlagsOf(
  db: SupabaseClient,
  matchIds: readonly string[],
): Promise<Map<string, boolean>> {
  if (matchIds.length === 0) return new Map();
  const rows = await pagedReadOrFault('the read of matches', () =>
    readEveryRowInChunks<string, CopyRow>(matchIds, (piece, after) => {
      const query = db.from('matches').select(COPIES_SELECT).in('id', piece).order('id');
      const page = (after === undefined ? query : query.gt('id', after)).limit(READ_PAGE);
      return page as unknown as PromiseLike<PageAnswer<CopyRow>>;
    }),
  );
  return new Map(rows.map((row) => [row.id, copyHoldsDuels(row)]));
}

/**
 * One bout's flag from `duelFlagsOf`. A bout the copies read did not return (deleted between the
 * two reads, or a fault of the read) is listed with no duels, and the log names it.
 */
export function duelFlagOf(flags: ReadonlyMap<string, boolean>, matchId: string): boolean {
  const flag = flags.get(matchId);
  if (flag !== undefined) return flag;
  logger.warn(`Bout ${matchId}: no rules copy read: listed with no duels`);
  return false;
}
