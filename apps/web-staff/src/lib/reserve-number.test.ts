/**
 * A Reserve's number with a declared Order (slice 5, call 11): the first number she took in this
 * Match (ruling 1282), else the number the Order gives her, else the leaving Fighter's (rulings 1191,
 * 1204). The queue writes it (`reserveNumberOf`); the picker shows the same number before it does.
 */
import type { DeclaredOrders, TeamOrder } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT, lineupRow } from '../hooks/who-starts.fixtures';
import { numberFor, questionOf } from './fighter-picker';
import { declaredNumberOf, reserveNumberOf } from './reserve-number';

const LYON = 'team-lyon';

/** Lyon: Anna 1, Ben 2, Chloé 3, Dan a Reserve. */
const BOUT: MatchInfo = {
  ...TEAM_BOUT,
  status: 'paused',
  redTeam: {
    size: 3,
    members: [
      { teamSlotId: 'slot-anna', position: 1, name: 'Anna' },
      { teamSlotId: 'slot-ben', position: 2, name: 'Ben' },
      { teamSlotId: 'slot-chloe', position: 3, name: 'Chloé' },
      { teamSlotId: 'slot-dan', position: null, name: 'Dan' },
    ],
  },
};

/** Lyon declares 3, 1, 2, with Dan at 2. */
const DAN_AT_2: TeamOrder = {
  teamId: LYON,
  places: [
    { position: 3, teamSlotId: 'slot-chloe' },
    { position: 1, teamSlotId: 'slot-anna' },
    { position: 2, teamSlotId: 'slot-dan' },
  ],
};

const PAIR: DeclaredOrders = {
  clientUuid: 'pair-1',
  recordedAt: '2026-12-05T09:58:00.000Z',
  teams: [
    {
      teamId: LYON,
      places: DAN_AT_2.places.map((place) => ({ ...place, name: null, removed: false })),
    },
  ],
};

const on = (turn: number, position: number, teamSlotId: string) =>
  lineupRow({ id: `lu-${turn}`, turn, position, teamSlotId, name: null });

/** Dan's number on "Change fighter": as the picker shows it, and as the queue writes it. */
function dansNumber(rows: ReturnType<typeof on>[]) {
  const question = questionOf(BOUT, rows, { kind: 'change', corner: 'red' }, {}, PAIR);
  const side = question!.sides[0];
  const dan = side.entries.find((entry) => entry.key === 'reserve-slot-dan')!;
  return {
    shown: numberFor(side, dan),
    written: reserveNumberOf(rows, LYON, 'slot-dan', DAN_AT_2, null),
  };
}

describe('a Reserve’s number with an Order', () => {
  it('Dan declared at 2, picked while Anna (1) leaves: 2, not 1', () => {
    const rows = [on(1, 1, 'slot-anna')];
    expect(dansNumber(rows)).toEqual({ shown: 2, written: 2 });
    // Without the Order he takes the leaving Fighter's number.
    expect(reserveNumberOf(rows, LYON, 'slot-dan', null, null)).toBe(1);
  });

  it('Dan who took 1 earlier in this Match keeps 1 (ruling 1282 before the Order)', () => {
    const rows = [on(1, 1, 'slot-anna'), on(2, 1, 'slot-dan'), on(3, 1, 'slot-anna')];
    expect(dansNumber(rows)).toEqual({ shown: 1, written: 1 });
  });

  it('a Reserve the Order does not name: the leaving Fighter’s number', () => {
    const rows = [on(1, 3, 'slot-chloe')];
    expect(reserveNumberOf(rows, LYON, 'slot-eve', DAN_AT_2, null)).toBe(3);
  });
});

describe('a Reserve’s number in a series of duels (Call 29)', () => {
  /** Four regular duels; duel 5 is the extra one. */
  const duel = (n: number) => ({ duel: n, rounds: 4 });

  it('a regular duel: the duel’s number (place N of the Order, else N), never the leaving Fighter’s', () => {
    // Dan took 1 earlier and Chloé (3) is on. The Order 3, 1, 2: duel 1 is fought as 3, duel 2 as 1.
    const rows = [on(1, 1, 'slot-dan'), on(2, 3, 'slot-chloe')];
    expect(reserveNumberOf(rows, LYON, 'slot-dan', DAN_AT_2, duel(1))).toBe(3);
    expect(reserveNumberOf(rows, LYON, 'slot-eve', DAN_AT_2, duel(2))).toBe(1);
    expect(reserveNumberOf(rows, LYON, 'slot-eve', null, duel(2))).toBe(2);
  });

  it('the extra duel: her first number, else the Order’s, else the leaving Fighter’s (1282)', () => {
    const rows = [on(1, 1, 'slot-dan'), on(2, 3, 'slot-chloe')];
    expect(reserveNumberOf(rows, LYON, 'slot-dan', null, duel(5))).toBe(1);
    expect(reserveNumberOf([on(1, 3, 'slot-chloe')], LYON, 'slot-dan', DAN_AT_2, duel(5))).toBe(2);
    expect(reserveNumberOf([on(1, 3, 'slot-chloe')], LYON, 'slot-eve', null, duel(5))).toBe(3);
  });
});

describe('declaredNumberOf', () => {
  it('the number of the member’s place; null with no Order, no member, or a member not in it', () => {
    expect(declaredNumberOf(DAN_AT_2, 'slot-dan')).toBe(2);
    expect(declaredNumberOf(null, 'slot-dan')).toBeNull();
    // An empty Slot's place names nobody: a pick of no member is not "named" there.
    const empty3: TeamOrder = { teamId: LYON, places: [{ position: 3, teamSlotId: null }] };
    expect(declaredNumberOf(empty3, null)).toBeNull();
    expect(declaredNumberOf(DAN_AT_2, 'slot-eve')).toBeNull();
  });
});
