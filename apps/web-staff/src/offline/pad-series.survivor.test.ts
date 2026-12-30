/**
 * Survivor's tally on the pad (slice 3 plan, S5; calls 18-20, rulings 1234, 1294): the bout's
 * series counts the points each Slot took, on the server's list and the queue, by the scorer's own
 * test (`survivorInForce`) and count (`pointsTaken`), each hit priced by the server's pricer under
 * the bout's afterblow mode. The gold and the End that read it are S6's: no End is asserted here.
 *
 * Paris (red) fights Lyon (blue), teams of 3, "each team on its own, 5 points". A queued hit is
 * built as the screen builds it: an outbox row through `pendingRowsForMatch`.
 */
import 'fake-indexeddb/auto';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  DEFAULT_SCORING_CONFIG,
  type AfterblowMode,
  type MatchFormatConfig,
} from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, type OutboxEntry } from './db';
import { getPendingForMatch, quarantine, requeueRejectedEntry } from './outbox';
import { padSeries, type PadSeriesArgs } from './pad-series';
import { bout } from './pad-series.fixtures';
import { pendingRowsForMatch } from './pending-events';
import { clearAll } from './sync.lineup.fixtures';

const SURVIVOR: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamSwap: { count: 'points', every: 5, who: 'own' },
};

/** The relay of one round, both teams of 3, under survivor. */
const relay = (over: Partial<PadSeriesArgs> = {}) =>
  bout({
    bestOf: 1,
    matchFormat: SURVIVOR,
    redTeamSize: 3,
    blueTeamSize: 3,
    redSideId: 'team-paris',
    blueSideId: 'team-lyon',
    ...over,
  });

let seq = 0;

/** A hit on the server's list, its raw columns as `listExchanges` spreads them. */
function listed(striker: 'red' | 'blue', value: number, stamps: Stamps = {}): ExchangeRow {
  seq += 1;
  return {
    id: `srv-${seq}`,
    client_uuid: `listed-${seq}`,
    sequence: seq,
    type: 'clean',
    voided: false,
    occurredAt: '2026-12-03T10:00:00.000Z',
    scoringSide: striker,
    scoreDelta: value,
    defenderDelta: null,
    first_striker_color: striker,
    first_strike_value: value,
    afterblow_value: null,
    red_position: stamps.red ?? null,
    blue_position: stamps.blue ?? null,
  };
}

type Stamps = { red?: number; blue?: number };

/** A hit the tablet holds: `striker` hits for `value`; the Slot numbers on the piste at the tap. */
function queuedHit(striker: 'red' | 'blue', value: number, stamps: Stamps = {}): OutboxEntry {
  seq += 1;
  const stamp = (position: number | undefined, side: string) =>
    position === undefined ? {} : { [side]: { teamSlotId: `slot-${position}`, position } };
  return {
    clientUuid: `queued-${seq}`,
    matchId: 'm1',
    sequence: seq,
    type: 'clean',
    occurredAt: '2026-12-03T10:00:00.000Z',
    firstStrikerColor: striker,
    firstStrikeValue: value,
    ...stamp(stamps.red, 'redStamp'),
    ...stamp(stamps.blue, 'blueStamp'),
    createdAt: seq,
    attempts: 0,
  };
}

/** The queue as the screen reads it: its rows, priced under the bout's afterblow mode. */
const queuedRows = (entries: OutboxEntry[], afterblowMode: AfterblowMode = 'full') =>
  pendingRowsForMatch({
    entries,
    config: { ...DEFAULT_SCORING_CONFIG, afterblowMode },
    scoringUnit: 'points',
    serverExchanges: [],
    serverPenalties: [],
    serverCorrections: [],
    serverProtests: [],
  }).exchanges;

const side = (byNumber: Record<number, number>, unnumbered = 0) => ({
  size: 3,
  byNumber,
  unnumbered,
});

describe("the tally of a survivor bout: the server's list and the queue", () => {
  it('counts each hit on the number stamped on the side that took it', () => {
    // On the list: Paris hit Lyon's Anna (1) for 3. Queued: Paris hits Lyon's Ben (2) for 4, and
    // Lyon hits Paris's Marc (1) for 2.
    const queued = queuedRows([
      queuedHit('red', 4, { red: 1, blue: 2 }),
      queuedHit('blue', 2, { red: 1, blue: 2 }),
    ]);
    const series = padSeries(relay({ exchanges: [listed('red', 3, { blue: 1 })], queued }));
    expect(series.survivor).toEqual({ red: side({ 1: 2 }), blue: side({ 1: 3, 2: 4 }) });
  });

  it('counts a queued hit with no stamp with no number (ruling 1234)', () => {
    const series = padSeries(relay({ queued: queuedRows([queuedHit('red', 4)]) }));
    expect(series.survivor).toEqual({ red: side({}), blue: side({}, 4) });
  });

  it('counts a listed hit with no stamp with no number', () => {
    const series = padSeries(relay({ exchanges: [listed('red', 3)] }));
    expect(series.survivor?.blue).toEqual(side({}, 3));
  });
});

describe("an afterblow is priced under the bout's afterblow mode", () => {
  // Paris strikes Lyon's Anna (1) first for 3; Anna hits Paris's Marc (1) back for 1.
  const afterblow = (): OutboxEntry => ({
    ...queuedHit('red', 3, { red: 1, blue: 1 }),
    type: 'afterblow',
    afterblowValue: 1,
  });

  it('deductive: Lyon, hit first, takes the netted 2; Paris, the afterblow side, takes 0', () => {
    const queued = queuedRows([afterblow()], 'deductive');
    const series = padSeries(relay({ afterblowMode: 'deductive', queued }));
    expect(series.survivor).toEqual({ red: side({}), blue: side({ 1: 2 }) });
  });

  it('full: Lyon takes 3 and Paris takes 1', () => {
    const series = padSeries(relay({ queued: queuedRows([afterblow()]) }));
    expect(series.survivor).toEqual({ red: side({ 1: 1 }), blue: side({ 1: 3 }) });
  });
});

describe('a bout not fought under survivor has no tally', () => {
  const hits = { exchanges: [listed('red', 3, { blue: 1 })] };

  it("a Fighter's bout: no team, no size", () => {
    const series = padSeries(relay({ ...hits, redTeamSize: null, blueTeamSize: null }));
    expect(series).not.toHaveProperty('survivor');
  });

  it('a team bout with one size not known, as the scorer reads it', () => {
    expect(padSeries(relay({ ...hits, blueTeamSize: null }))).not.toHaveProperty('survivor');
  });

  it('a team bout under another swap rule', () => {
    const together: MatchFormatConfig = {
      ...SURVIVOR,
      teamSwap: { count: 'points', every: 5, who: 'together' },
    };
    const series = padSeries(relay({ ...hits, matchFormat: together }));
    expect(series).not.toHaveProperty('survivor');
  });
});

describe('a held hit counts nowhere until Retry; the hits queued behind it still count', () => {
  beforeEach(clearAll);

  /** The bout's queue as the screen reads it from the store: a held row is not in it. */
  const shown = async () =>
    padSeries(relay({ queued: queuedRows(await getPendingForMatch('m1')) })).survivor;

  it("Ben's hit is held; Anna's and Chloé's behind it count, and Ben's counts once retried", async () => {
    const ids = await db.outbox.bulkAdd(
      [
        queuedHit('red', 3, { blue: 2 }),
        queuedHit('red', 4, { blue: 1 }),
        queuedHit('red', 1, { blue: 3 }),
      ],
      { allKeys: true },
    );
    await quarantine(ids[0]!, 'refused');
    expect(await shown()).toEqual({ red: side({}), blue: side({ 1: 4, 3: 1 }) });

    await requeueRejectedEntry(ids[0]!);
    expect(await shown()).toEqual({ red: side({}), blue: side({ 1: 4, 2: 3, 3: 1 }) });
  });
});
