import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, OnPisteRow } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { ExchangeRow } from '../types/match-events';
import type { TvBout } from './bout';
import { nextOnTv, survivorOnTv } from './survivor';

/**
 * Survivor on the TV and who is next (slice 4, calls 23 and 27). Lyon (red: Anna 1, Ben 2, Dora 3,
 * Chloé a Reserve) meets Paris (blue, no names). "Each team on its own, 5 points".
 */
const LYON: BoutTeam = {
  size: 3,
  members: [
    { teamSlotId: 'anna', position: 1, name: 'Anna' },
    { teamSlotId: 'ben', position: 2, name: 'Ben' },
    { teamSlotId: 'dora', position: 3, name: 'Dora' },
    { teamSlotId: 'chloe', position: null, name: 'Chloé' },
  ],
};
const PARIS: BoutTeam = { size: 3, members: [] };
const OWN_5: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamSwap: { count: 'points', every: 5, who: 'own' },
};

let turn = 0;
const on = (who: string | null, position: number, teamId = 'lyon'): OnPisteRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: who,
  name: who,
  removed: false,
  occurredAt: `2026-12-04T10:00:${String(turn).padStart(2, '0')}.000Z`,
  voided: false,
});

const bout = (more: Partial<TvBout> = {}): TvBout => ({
  matchFormat: OWN_5,
  phaseType: 'pool',
  matchNumberLabel: '1',
  currentRound: 1,
  bestOf: 1,
  redSideId: 'lyon',
  blueSideId: 'paris',
  redTeam: LYON,
  blueTeam: PARIS,
  lineups: [on('anna', 1)],
  ...more,
});

let n = 0;
/** A stored row: what each side gained, the numbers stamped. */
function row(
  red: number,
  blue: number,
  redPosition: number | null,
  more: Partial<ExchangeRow> = {},
) {
  n += 1;
  return {
    id: `x${n}`,
    sequence: n,
    type: 'clean',
    voided: false,
    occurredAt: '2026-12-04T10:00:00.000Z',
    round_number: 1,
    red_score_delta: red,
    blue_score_delta: blue,
    red_position: redPosition,
    blue_position: null,
    ...more,
  } satisfies ExchangeRow;
}

describe('survivorOnTv: the stored points of the round, on the numbers', () => {
  it('counts what the other side gained, on the number stamped; a deductive afterblow as stored', () => {
    const rows = [
      row(0, 2, 1),
      // Lyon's 3 with Paris's afterblow of 1, deductive: stored 2 to Lyon, 0 to Paris.
      row(2, 0, 2, {
        type: 'afterblow',
        first_striker_color: 'red',
        first_strike_value: 3,
        afterblow_value: 1,
      }),
      row(0, 4, 1, { voided: true }),
    ];
    expect(survivorOnTv(bout(), rows)).toEqual({
      red: { size: 3, byNumber: { 1: 2 }, unnumbered: 0 },
      blue: { size: 3, byNumber: {}, unnumbered: 2 },
    });
  });

  it('nothing on a bout of Fighters, nor with no survivor rule', () => {
    expect(survivorOnTv(bout({ redTeam: null, blueTeam: null }), [row(0, 2, 1)])).toBeNull();
    const together = {
      ...OWN_5,
      teamSwap: { count: 'points', every: 5, who: 'together' } as const,
    };
    expect(survivorOnTv(bout({ matchFormat: together }), [row(0, 2, 1)])).toBeNull();
  });
});

describe("nextOnTv: the pad's own proposal, on the server's rows", () => {
  it('follows a Reserve (ruling 1282): Chloé took number 2, so number 2 brings Chloé back', () => {
    const lineups = [on('anna', 1), on('chloe', 2), on('dora', 3), on('anna', 1)];
    expect(nextOnTv(bout({ lineups }), [], 'red')).toEqual({
      position: 2,
      teamSlotId: 'chloe',
      name: 'Chloé',
      removed: false,
    });
  });

  it("skips a number survivor used up, as the pad's proposal does", () => {
    // Ben (2) has taken 5: Anna on, next is Dora (3).
    const rows = [row(0, 5, 2)];
    expect(nextOnTv(bout(), rows, 'red')).toMatchObject({ position: 3, name: 'Dora' });
  });

  it('nothing for Paris, which has no names (ruling 723), nor with line-ups not read', () => {
    const lineups = [on('anna', 1), on(null, 1, 'paris')];
    expect(nextOnTv(bout({ lineups }), [], 'blue')).toBeNull();
    expect(nextOnTv(bout({ lineups: 'unknown' }), [], 'red')).toBeNull();
  });
});

describe('nextOnTv with a declared Order (slice 5, call 11)', () => {
  const lyon = (...numbers: number[]) => ({
    teamId: 'lyon',
    places: numbers.map((position) => ({ position, teamSlotId: null, name: null, removed: false })),
  });
  const PAIR = {
    clientUuid: 'pair-1',
    recordedAt: '2026-12-05T09:58:00.000Z',
    teams: [lyon(1, 3, 2)],
  };

  it('follows the Order: Lyon declares 1, 3, 2, Anna on → Dora (3), not Ben', () => {
    expect(nextOnTv(bout({ orders: PAIR }), [], 'red')).toMatchObject({
      position: 3,
      name: 'Dora',
    });
  });

  it('a payload with no `orders` key (an API of before slice 5): the Slot order', () => {
    expect(nextOnTv(bout(), [], 'red')).toMatchObject({ position: 2, name: 'Ben' });
    expect(nextOnTv(bout({ orders: null }), [], 'red')).toMatchObject({ position: 2, name: 'Ben' });
  });

  it("a pair not read ('unknown'): no next, as with line-ups not read", () => {
    expect(nextOnTv(bout({ orders: 'unknown' }), [], 'red')).toBeNull();
  });

  // Closing review 3, I-1: "Start round 2" puts place 1 on (ruling 1256), nobody is asked.
  describe('at a round break of a best of 3, Lyon declaring 3, 1, 2', () => {
    const BREAK = { bestOf: 3, awaitingRoundAdvance: true } as const;
    const ORDER_312 = { ...PAIR, teams: [lyon(3, 1, 2)] };

    it('round 1 ends with Anna (1) on: next is place 1, Dora (3), not Ben', () => {
      expect(nextOnTv(bout({ ...BREAK, orders: ORDER_312 }), [], 'red')).toMatchObject({
        position: 3,
        name: 'Dora',
      });
    });

    it('place 1 already on (its rows landed before the press): the next change, as today', () => {
      const lineups = [on('dora', 3)];
      expect(nextOnTv(bout({ ...BREAK, orders: ORDER_312, lineups }), [], 'red')).toMatchObject({
        position: 1,
        name: 'Anna',
      });
    });

    it('no pair: the Slot order, as today', () => {
      expect(nextOnTv(bout({ ...BREAK, orders: null }), [], 'red')).toMatchObject({
        position: 2,
        name: 'Ben',
      });
    });
  });
});
