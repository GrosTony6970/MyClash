import { afterEach, describe, expect, it, vi } from 'vitest';
import { SLOTS } from '../matches/team-scorers.fixtures';
import {
  ANNA,
  BEN,
  CHLOE,
  EVENT,
  TOURNAMENT,
  bout,
  door,
  lyonRedHit,
  req,
} from './public-teams.fixtures';

/**
 * A team's page sums who scored on the PERSON, not on her member row (rulings 1180, 1282: "who
 * scored is per person"). A roster save gives a person who changes number a new member row, and
 * retires the old one (0298). Lyon fights bout A with Anna on number 1; the organiser then moves
 * her to number 3; she fights bout B on her new row. Ben stays on number 2 in both.
 */

afterEach(() => {
  vi.restoreAllMocks();
});

const ANNA_ON_3 = 'slot-anna-3';
const row = (id: string) => ({ ...SLOTS.find((slot) => slot.id === id)!, is_captain: false });

/** Anna's old row retired by the save, her new one live: one Person on both. */
const LYON_AFTER_SAVE = [
  { ...row(ANNA), retired_at: '2026-12-05T09:30:00Z' },
  { ...row(ANNA), id: ANNA_ON_3, position: 3 },
  row(BEN),
  { ...row(CHLOE), is_captain: true },
];

const BOUTS = [
  bout('bout-a', '2026-12-05T09:00:00Z', { red_score: 10, blue_score: 0 }),
  bout('bout-h', '2026-12-05T10:00:00Z', { red_score: 8, blue_score: 0 }),
];

const EXCHANGES = [
  lyonRedHit('bout-a', 1, 'red', 3, [ANNA, 1]),
  lyonRedHit('bout-a', 2, 'red', 3, [ANNA, 1]),
  lyonRedHit('bout-a', 3, 'red', 4, [BEN, 2]),
  lyonRedHit('bout-h', 1, 'red', 4, [BEN, 2]),
  lyonRedHit('bout-h', 2, 'red', 4, [ANNA_ON_3, 3]),
];

describe('a team`s page: who scored, on the person', () => {
  it('Anna on two member rows over two bouts is one row of 10, and the top scorer over Ben`s 8', async () => {
    const { controller } = door({ bouts: BOUTS, exchanges: EXCHANGES, lyonSlots: LYON_AFTER_SAVE });

    const { scorers } = await controller.page(EVENT, TOURNAMENT, 'lyon', req());

    expect(scorers).toEqual({
      rows: [
        // Her number in the first bout; her link read from either of her rows.
        {
          name: 'Anna Martin',
          position: 1,
          removed: false,
          fighterSlug: 'anna-martin',
          scored: 10,
          taken: 0,
        },
        { name: 'Ben Martin', position: 2, removed: false, fighterSlug: null, scored: 8, taken: 0 },
      ],
      fromCards: 0,
      top: { scored: 10, names: ['Anna Martin'] },
    });
  });
});
