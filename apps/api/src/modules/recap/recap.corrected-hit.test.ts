/**
 * A hit corrected after the bout keeps its place in the recap (ruling 1970). A correction is a new row: the last
 * sequence, the time of the correction, no clock. The row it replaces is voided, and is read only for its place.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { cardOf, fought, hit, played, recapWorld } from './fighter.fixtures';
import type { HitRow } from './fighter-reads';

beforeEach(() => quietFailedCalls());

/** The correction of another hit, typed in the evening; `voided` when it was corrected in its turn. */
const correction = (sequence: number, corrects: number, over: Partial<HitRow> = {}) => ({
  ...hit(sequence, { occurred_at: `2026-12-26T18:0${sequence}:00Z`, clock_time_ms: null, ...over }),
  corrected_exchange_id: `x-m-pool-${corrects}`,
  voided: false,
});
const entered = (row: HitRow, voided = false) => ({ ...row, corrected_exchange_id: null, voided });

/**
 * The Pool bout she won 3–1, whose first hit, at four seconds, was typed as 3 points, then as 2, and is worth 1.
 * The later hits are at eight seconds, for the other, and at twelve.
 */
const correctedTwice = () =>
  recapWorld((tables) => {
    tables.matches.rows = [played(fought('m-pool', [3, 1]))];
    tables.exchanges.rows = [
      // The read is paged by id, so the last version can come first.
      correction(5, 4),
      { ...correction(4, 1, { first_strike_value: 2 }), voided: true },
      entered(hit(1, { first_strike_value: 3 }), true),
      entered(hit(2, { first_striker_color: 'blue' })),
      entered(hit(3, { first_strike_value: 2 })),
    ];
  }).recapOf();

describe('a hit that was corrected twice', () => {
  it('stands on the line where the first one stood, with its clock, and no voided row is on it', async () => {
    const line = cardOf(await correctedTwice(), 'bestWin')?.line?.exchanges ?? [];
    expect([...line].sort((one, other) => one.sequence - other.sequence)).toMatchObject([
      { sequence: 1, occurredAt: '2026-12-26T09:01:00Z', clockTimeMs: 4_000, scoreDelta: 1 },
      { sequence: 2, clockTimeMs: 8_000, scoringSide: 'blue' },
      { sequence: 3, clockTimeMs: 12_000, scoreDelta: 2 },
    ]);
  });

  it('counts its points once, and is again the fastest hit', async () => {
    expect(cardOf(await correctedTwice(), 'points')).toMatchObject({ points: 3, fastestMs: 4_000 });
  });
});
