import type {
  ClockSnapshot,
  ExchangeRow,
  MatchProtest,
  MatchScoreCorrection,
  Penalty,
} from '../types/match-events';
import type { LiveMatchRead } from './live-match-read';

/**
 * The side reads a live scoreboard holds (its cards, corrections, protests, Exchanges and clock), and the bout
 * they were read for. Pure: `useLiveMatch` holds them and runs each read through here.
 *
 * A side read that answered replaces its rows. One that failed keeps the rows held for the same
 * bout, and none of another: the piste TV keeps one board from bout to bout, so without the bout's
 * own tag a failed read on the next bout would draw the last bout's hits, cards and clock under it
 * (closing review 4b, M2).
 */
export interface SideRows {
  matchId: string | null;
  penalties: Penalty[];
  corrections: MatchScoreCorrection[];
  protests: MatchProtest[];
  exchanges: ExchangeRow[];
  clock: ClockSnapshot | null;
}

export const NO_SIDE_ROWS: SideRows = {
  matchId: null,
  penalties: [],
  corrections: [],
  protests: [],
  exchanges: [],
  clock: null,
};

/** The side rows after a read of `matchId` that found the bout. */
export function sideRowsAfter(
  read: Extract<LiveMatchRead, { ok: true }>,
  matchId: string,
  held: SideRows,
): SideRows {
  const same = held.matchId === matchId;
  return {
    matchId,
    penalties: read.penalties ?? (same ? held.penalties : []),
    corrections: read.corrections ?? (same ? held.corrections : []),
    protests: read.protests ?? (same ? held.protests : []),
    exchanges: read.exchanges ?? (same ? held.exchanges : []),
    clock: read.clock ?? (same ? held.clock : null),
  };
}
