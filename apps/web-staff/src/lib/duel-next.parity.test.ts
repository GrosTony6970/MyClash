/**
 * One "next" on a duel bout (slice 6 plan, calls 28 and 29; rulings 1239, 1243, 1309): the pad's
 * "Who fights?" pre-choice for duel N + 1 (`questionOf` → `duelSideOf`, its chosen entry) and the
 * hall TV's "next" during duel N (`nextOnTv`, from the BUILT `@myclash/ui/team-show` dist, as the
 * TV gets it) name the same Fighter on the same rows and pair. `packages/ui` cannot import the
 * pad, so the check lives here, as `next-with-order.parity.test.ts`.
 *
 * Lyon (red): Anna 1, Ben 2, Chloé 3, seat 4 empty, David a Reserve. Paris (blue): Xavier 1,
 * Yann 2, Zoé 3, Will 4. A Pool of 4 duels.
 */
import { DEFAULT_MATCH_FORMAT_CONFIG, type MatchFormatConfig } from '@myclash/types';
import type { BoutTeam, DeclaredOrders, OnPiste } from '@myclash/types/lineups';
import { nextOnTv, type TvBout } from '@myclash/ui/team-show';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import type { UnionRow } from '../offline/kept-lineups';
import { questionOf, type PickerCorner } from './fighter-picker';

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const member = (name: string, position: number | null) => ({
  teamSlotId: `slot-${name}`,
  position,
  name,
});
const LYON_TEAM: BoutTeam = {
  size: 4,
  members: [member('anna', 1), member('ben', 2), member('chloe', 3), member('david', null)],
};
const PARIS_TEAM: BoutTeam = {
  size: 4,
  members: [member('xavier', 1), member('yann', 2), member('zoe', 3), member('will', 4)],
};
const DUELS: MatchFormatConfig = {
  ...DEFAULT_MATCH_FORMAT_CONFIG,
  teamDuels: {
    pool: { count: 4, fightAll: true },
    bracket: { count: 4, fightAll: false },
    finals: { count: 4, fightAll: false },
  },
};

const PAD: MatchInfo = { ...TEAM_BOUT, status: 'paused', redTeam: LYON_TEAM, blueTeam: PARIS_TEAM };

let turn = 0;
/** `name` fights `duel` for `teamId` on number `position`. */
const pick = (teamId: string, duel: number, position: number, name: string): UnionRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: `slot-${name}`,
  name,
  removed: false,
  occurredAt: new Date(Date.parse('2026-12-08T10:00:00.000Z') + turn * 1000).toISOString(),
  voided: false,
  duel,
});

const tvOf = (rows: UnionRow[], duel: number, orders: DeclaredOrders | null): TvBout => ({
  matchFormat: DUELS,
  phaseType: 'pool',
  matchNumberLabel: 'L1-P1-M02',
  currentRound: duel,
  bestOf: 4,
  redSideId: LYON,
  blueSideId: PARIS,
  redTeam: LYON_TEAM,
  blueTeam: PARIS_TEAM,
  lineups: rows,
  orders,
  awaitingRoundAdvance: false,
});

/** The pad's pre-chosen Fighter for `duel` on `corner`: a Slot row id, or the seat of a number. */
function padNext(
  rows: UnionRow[],
  corner: PickerCorner,
  duel: number,
  pair: DeclaredOrders | null,
) {
  const question = questionOf(PAD, rows, { kind: 'duel', duel, rounds: 4 }, {}, pair);
  const side = question?.sides.find((one) => one.corner === corner);
  const entry = side?.entries.find((one) => one.key === side.chosen);
  return entry ? (entry.teamSlotId ?? `seat-${entry.seat}`) : null;
}

const tvNext = (next: OnPiste | null) =>
  next === null ? null : (next.teamSlotId ?? `seat-${next.position}`);

/** Both name the same Fighter for duel `duel`, during duel `duel - 1`: that Fighter. */
function both(rows: UnionRow[], corner: PickerCorner, duel: number, pair: DeclaredOrders | null) {
  const pad = padNext(rows, corner, duel, pair);
  expect(tvNext(nextOnTv(tvOf(rows, duel - 1, pair), [], corner))).toBe(pad);
  return pad;
}

const ANNA_XAVIER = () => [pick(LYON, 1, 1, 'anna'), pick(PARIS, 1, 1, 'xavier')];

describe('"next" on a duel bout: the pad and the TV name the same Fighter', () => {
  it('the plain story: after Anna–Xavier, Ben and Yann', () => {
    const rows = ANNA_XAVIER();
    expect(both(rows, 'red', 2, null)).toBe('slot-ben');
    expect(both(rows, 'blue', 2, null)).toBe('slot-yann');
  });

  it('Anna late, Ben fought duel 1: Anna for duel 2', () => {
    const rows = [pick(LYON, 1, 2, 'ben'), pick(PARIS, 1, 1, 'xavier')];
    expect(both(rows, 'red', 2, null)).toBe('slot-anna');
  });

  it('Lyon’s Order 3, 1, 2, 4: after Chloé, Anna (place 2)', () => {
    const name = (position: number, who: string) => ({
      position,
      teamSlotId: `slot-${who}`,
      name: who,
      removed: false,
    });
    const pair: DeclaredOrders = {
      clientUuid: 'pair-1',
      recordedAt: '2026-12-08T09:58:00.000Z',
      teams: [
        {
          teamId: LYON,
          places: [name(3, 'chloe'), name(1, 'anna'), name(2, 'ben'), name(4, 'david')],
        },
      ],
    };
    const rows = [pick(LYON, 1, 3, 'chloe'), pick(PARIS, 1, 1, 'xavier')];
    expect(both(rows, 'red', 2, pair)).toBe('slot-anna');
  });

  it('a Reserve on an empty seat: David for duel 4, Lyon’s seat 4 has no member', () => {
    const rows = [
      ...ANNA_XAVIER(),
      pick(LYON, 2, 2, 'ben'),
      pick(PARIS, 2, 2, 'yann'),
      pick(LYON, 3, 3, 'chloe'),
      pick(PARIS, 3, 3, 'zoe'),
    ];
    expect(both(rows, 'red', 4, null)).toBe('slot-david');
    expect(both(rows, 'blue', 4, null)).toBe('slot-will');
  });

  it('a "Wrong Fighter" fix in duel 1 (Anna, then Ben): Anna for duel 2, who has not fought', () => {
    const rows = [...ANNA_XAVIER(), pick(LYON, 1, 2, 'ben')];
    expect(both(rows, 'red', 2, null)).toBe('slot-anna');
  });
});
