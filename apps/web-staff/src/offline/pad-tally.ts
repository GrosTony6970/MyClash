/**
 * What a round's rows add up to on the pad beside its score: the doubles, the venues won and,
 * under survivor, the points each Slot took. The server's rows plus the tablet's. `padSeries`
 * asks it for the round it stands on.
 *
 * Pure: no store, no React. The caller gives the rows of one round.
 */
import {
  exchangeDeltas,
  type AfterblowMode,
  type CapScore,
  type MatchFormatConfig,
} from '@myclash/types';
import type { BoutTeam } from '@myclash/types/lineups';
import { pointsTaken, survivorInForce } from '@myclash/types/team-swap';
import { isWonVenue, type ExchangeRow } from '@myclash/ui';

type Color = 'red' | 'blue';

/** What the tally reads of the bout, beside its rows. */
export interface TallyBout {
  matchFormat: MatchFormatConfig;
  /** The bout's afterblow mode (`rulesOnPad`): survivor's tally prices each hit under it. */
  afterblowMode: AfterblowMode;
  /** Each team's size; null for a side that is no team, or whose size is not known. */
  redTeamSize: number | null;
  blueTeamSize: number | null;
}

/** A venue `side` won: a clean hit of theirs. Read from the exchange type, as the server does. */
const wonVenue = (side: Color) => (row: ExchangeRow) => isWonVenue(row) && row.scoringSide === side;

/**
 * The doubles and the venues won of a round's rows: the server's, plus the tablet's. Under
 * survivor, the points each Slot took on them too.
 */
export function tally(
  bout: TallyBout,
  server: readonly ExchangeRow[],
  queued: readonly ExchangeRow[],
) {
  const count = (test: (row: ExchangeRow) => boolean) =>
    server.filter(test).length + queued.filter(test).length;
  return {
    doubles: count((row) => row.type === 'double'),
    redVenuesWon: count(wonVenue('red')),
    blueVenuesWon: count(wonVenue('blue')),
    ...survivorTally(bout, [...server, ...queued]),
  };
}

/**
 * The points each team side took on these rows, when the bout is fought under survivor; else no
 * key, as the scorer adds none (call 19). The scorer's own test (`survivorInForce`, with both team
 * sizes given as "both sides are teams") and its own count (`pointsTaken`), on hits priced as the
 * scorer prices them: `exchangeDeltas` under the bout's afterblow mode, from the buttons as
 * pressed. A row with no stamp counts with no number (ruling 1234).
 *
 * The rows are the server's list and the queue, never a hit the server took that its list has
 * not brought yet (ruling 1294): after a send the tally reads that hit nowhere until the list
 * brings it, and lags with the board. A held row is in the inbox, not the queue: it counts
 * nowhere until Retry. The server decides.
 */
function survivorTally(bout: TallyBout, rows: readonly ExchangeRow[]): Pick<CapScore, 'survivor'> {
  const { matchFormat, redTeamSize: red, blueTeamSize: blue } = bout;
  if (typeof red !== 'number' || typeof blue !== 'number') return {};
  if (!survivorInForce(matchFormat, { bothTeams: true })) return {};
  return { survivor: pointsTaken(rows.map(takenRowOf(bout)), { red, blue }) };
}

/**
 * A row as survivor counts it: what each side gained on it, priced as the scorer prices it
 * (`exchangeDeltas` under the bout's afterblow mode, from the buttons as pressed), and the number
 * stamped on each side. Survivor's tally and its cue (`survivorCueTally`) price a row here alike.
 */
export const takenRowOf =
  ({ matchFormat, afterblowMode }: Pick<TallyBout, 'matchFormat' | 'afterblowMode'>) =>
  (row: ExchangeRow) => {
    const hit = {
      type: row.type,
      firstStrikerColor: row.first_striker_color ?? null,
      firstStrikeValue: row.first_strike_value ?? null,
      afterblowValue: row.afterblow_value ?? null,
    };
    const gained = exchangeDeltas(hit, afterblowMode, matchFormat.scoringUnit);
    const stamps = {
      redPosition: row.red_position ?? null,
      bluePosition: row.blue_position ?? null,
    };
    return { red: gained.red, blue: gained.blue, ...stamps };
  };

/** A team's size; null for a side that is no team, or whose roster was not read. */
export const teamSizeOf = (team: BoutTeam | 'unknown' | null | undefined): number | null =>
  team && team !== 'unknown' ? team.size : null;
