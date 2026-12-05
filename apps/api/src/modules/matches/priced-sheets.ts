import type { SupabaseClient } from '@supabase/supabase-js';
import type { PricedExchange } from '@myclash/rules';
import type { Match as RulesetMatch } from '@myclash/rulesets';
import { databaseFailed, pagedReadOrFault } from '../../common/database-failed';
import { READ_PAGE } from '../../common/postgrest-in-list';
import type { PageAnswer } from '../../common/read-every-row-by-id';
import { readEveryRowInChunks } from '../../common/read-every-row-in-chunks';
import { cardPoints } from './card-points';
import type { ClosedRound } from './closed-round-correction';
import { rowRound } from './sheet-round';

/**
 * The priced sheets of team bouts (slice 4 plan, call 15): what "who scored" is worked out from.
 * Nothing here is stored: each read prices the live Exchanges again, with the bout's own ruleset.
 */

type Row = Record<string, unknown>;

/** Who was on the piste for a team when a hit was entered (0297); both null on an old pad. */
export interface Stamp {
  teamSlotId: string | null;
  position: number | null;
}

/** One live Exchange, and what each side gained on it as the board counts it (`priced`). */
export interface PricedHit {
  /** The Exchange's id: internal, never on a wire. */
  id: string;
  round: number;
  red: number;
  blue: number;
  redStamp: Stamp;
  blueStamp: Stamp;
}

export interface SheetRound {
  round: number;
  /** The round's board, as shown. */
  red: number;
  blue: number;
  /** The doubles limit wiped the round's board. */
  zeroed: boolean;
}

export interface PricedSheet {
  matchId: string;
  redTeamId: string;
  blueTeamId: string;
  rounds: SheetRound[];
  roundsWon: { red: number; blue: number };
  /** The live Exchanges, in sequence order. */
  hits: PricedHit[];
  /** What the live cards add to each side, one entry per round of `rounds`. */
  cards: Array<{ round: number; red: number; blue: number }>;
  /** The closed rounds, as the scorer reads `rounds_json`: a series of duels lists them. */
  closed: ClosedRound[];
}

/** What the scorer gives one bout (`ScoringService.pricedSheets`). */
export interface PricedBout {
  match: Pick<RulesetMatch, 'redSideId' | 'blueSideId'>;
  /** Set on a team bout only: both team sizes read (call 14). */
  priced: PricedExchange[] | undefined;
  closedRounds: ClosedRound[];
}

/** Prices one bout from its row and its sheet rows (the exchanges in `sequence` order). */
export type PriceBout = (bout: Row, rawRows: Row[], penaltyRows: Row[]) => Promise<PricedBout>;

const CARD_SELECT = 'id, match_id, score_delta, registration_id, team_id, round_number';

/** The doubles limit's two ends that wipe the board (`endWinnerSideId`). */
const WIPED = new Set(['max_doubles', 'max_doubles_draw']);

/**
 * The sheets of the bouts `matchIds`: one read of the bouts (`boutSelect`, the select `price` needs),
 * one of their live Exchanges, one of their live cards, each paged by id. An unknown bout has no
 * sheet. A failed read is a fault, never an empty sheet; so is a bout `price` gives no priced list,
 * a team bout whose team sizes did not come back (call 15).
 */
export async function readPricedSheets(
  db: SupabaseClient,
  matchIds: readonly string[],
  boutSelect: string,
  price: PriceBout,
): Promise<PricedSheet[]> {
  const ids = [...new Set(matchIds)];
  // Race: three reads, not one moment. A void or a late hit landing between the bouts' read and
  // the Exchanges' gives one answer whose hits are new and whose boards are old. It heals: the
  // score is written after the Exchange, and the bout page reads again when the board changes
  // (`who-scored-read.ts`), the team page on its next refresh.
  const bouts = await readByIds('the read of matches', ids, (piece) =>
    db.from('matches').select(boutSelect).in('id', piece),
  );
  const exchanges = await readByIds('the read of exchanges', ids, (piece) =>
    db.from('exchanges').select('*').in('match_id', piece).eq('voided', false),
  );
  const cards = await readByIds('the read of match_penalties', ids, (piece) =>
    db.from('match_penalties').select(CARD_SELECT).in('match_id', piece).eq('voided', false),
  );
  const sheets: PricedSheet[] = [];
  for (const bout of bouts) {
    const id = bout['id'] as string;
    // Paged by id; the scorer counts in sequence order (`boutOf`).
    const rawRows = exchanges
      .filter((row) => row['match_id'] === id)
      .sort((a, b) => (a['sequence'] as number) - (b['sequence'] as number));
    const penaltyRows = cards.filter((row) => row['match_id'] === id);
    const priced = await price(bout, rawRows, penaltyRows);
    sheets.push(sheetOf(bout, rawRows, penaltyRows, priced));
  }
  return sheets;
}

/** One read, every page of every piece of `ids`; a refused page is a fault in `what`'s words. */
async function readByIds(
  what: string,
  ids: string[],
  query: (piece: string[]) => {
    order(column: string): {
      gt(column: string, value: string): { limit(count: number): PromiseLike<unknown> };
      limit(count: number): PromiseLike<unknown>;
    };
  },
): Promise<Row[]> {
  return pagedReadOrFault(what, () =>
    readEveryRowInChunks<string, Row>(ids, (piece, after) => {
      const page = query(piece).order('id');
      const next = after === undefined ? page : page.gt('id', after);
      return next.limit(READ_PAGE) as PromiseLike<PageAnswer<Row>>;
    }),
  );
}

function sheetOf(bout: Row, rawRows: Row[], penaltyRows: Row[], scored: PricedBout): PricedSheet {
  const { priced, match, closedRounds } = scored;
  if (!priced) throw databaseFailed('the read of the team sizes of matches', {});
  // Each hit takes the price of its own Exchange, by id: never by place in the list.
  const byId = new Map(priced.map((entry) => [entry.id, entry]));
  const hits = rawRows.map((row) => {
    const id = row['id'] as string;
    const price = byId.get(id);
    if (!price) throw new Error('The scorer gave no price for a live Exchange of a team bout');
    return {
      id,
      round: rowRound(row),
      red: price.red,
      blue: price.blue,
      redStamp: stampOf(row, 'red'),
      blueStamp: stampOf(row, 'blue'),
    };
  });
  const rounds = roundsOf(bout, closedRounds, [...rawRows, ...penaltyRows]);
  return {
    matchId: bout['id'] as string,
    redTeamId: bout['red_team_id'] as string,
    blueTeamId: bout['blue_team_id'] as string,
    rounds,
    roundsWon: {
      red: Number(bout['red_round_wins'] ?? 0),
      blue: Number(bout['blue_round_wins'] ?? 0),
    },
    hits,
    cards: rounds.map(({ round }) => ({
      round,
      ...cardPoints(
        match,
        penaltyRows.filter((row) => rowRound(row) === round),
      ),
    })),
    closed: closedRounds,
  };
}

const stampOf = (row: Row, side: 'red' | 'blue'): Stamp => ({
  teamSlotId: (row[`${side}_team_slot_id`] as string | null | undefined) ?? null,
  position: (row[`${side}_position`] as number | null | undefined) ?? null,
});

/**
 * Each round of the bout (ruling 1299), in order: those its closed snapshots hold, the open one, and
 * any a sheet row names. A closed round's board is its snapshot; any other is the bout's own board.
 */
function roundsOf(bout: Row, closedRounds: ClosedRound[], sheetRows: Row[]): SheetRound[] {
  const closed = new Map(closedRounds.map((snapshot) => [snapshot.round, snapshot]));
  const open = (bout['current_round'] as number | null) ?? 1;
  const numbers = new Set([...closed.keys(), open, ...sheetRows.map(rowRound)]);
  return [...numbers]
    .sort((a, b) => a - b)
    .map((round) => {
      const snapshot = closed.get(round);
      if (snapshot) {
        const { redScore: red, blueScore: blue, endReason } = snapshot;
        return { round, red, blue, zeroed: WIPED.has(endReason ?? '') };
      }
      return {
        round,
        red: Number(bout['red_score'] ?? 0),
        blue: Number(bout['blue_score'] ?? 0),
        zeroed: WIPED.has(String(bout['end_reason'] ?? '')),
      };
    });
}
