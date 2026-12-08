import { describe, expect, it } from 'vitest';
import { closedDuelsOf, duelListOf, type ClosedRoundLike } from './duels';
import type { OnPisteRow } from './lineups';

/**
 * The list of a series of duels (slice 6 plan, call 23): one entry per closed duel, who fought it
 * for each team, its board and how it ended. Lyon (red) meets Paris (blue): Anna 5–2 Xavier, Ben
 * 3–5 Yann, Chloé 5–4 Zoé.
 */

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const LILLE = 'team-lille';

let turn = 0;
const pick = (teamId: string, duel: number, position: number, name: string | null) =>
  ({
    teamId,
    turn: ++turn,
    position,
    teamSlotId: name === null ? null : `slot-${name}`,
    name,
    removed: false,
    occurredAt: `2026-12-05T10:${String(turn).padStart(2, '0')}:00.000Z`,
    voided: false,
    duel,
  }) satisfies OnPisteRow;

const closed = (
  round: number,
  redScore: number,
  blueScore: number,
  winnerColor: 'red' | 'blue' | null,
  endReason: string | null = 'time_limit',
): ClosedRoundLike => ({ round, redScore, blueScore, winnerColor, endReason });

const ROWS = [
  pick(LYON, 1, 1, 'Anna'),
  pick(PARIS, 1, 1, 'Xavier'),
  pick(LYON, 2, 2, 'Ben'),
  pick(PARIS, 2, 2, 'Yann'),
  pick(LYON, 3, 3, 'Chloé'),
  pick(PARIS, 3, 3, 'Zoé'),
];
const THREE = [closed(1, 5, 2, 'red'), closed(2, 3, 5, 'blue'), closed(3, 5, 4, 'red')];
const POOL = { rounds: 3, fightAll: true, extra: false, duels: true };
const BRACKET_OF_4 = { rounds: 4, fightAll: false, extra: true, duels: true };
const TEAMS = { red: { id: LYON, size: 3 }, blue: { id: PARIS, size: 3 } };

const named = (name: string, position: number) => ({ name, position, removed: false });
const NO_NUMBER = { name: null, position: null, removed: false };

describe('duelListOf', () => {
  it('lists each closed duel: who fought it, its board, its winner', () => {
    expect(duelListOf(THREE, ROWS, TEAMS, POOL)).toEqual([
      {
        duel: 1,
        red: named('Anna', 1),
        blue: named('Xavier', 1),
        redScore: 5,
        blueScore: 2,
        winner: 'red',
        lost: null,
        extra: false,
      },
      {
        duel: 2,
        red: named('Ben', 2),
        blue: named('Yann', 2),
        redScore: 3,
        blueScore: 5,
        winner: 'blue',
        lost: null,
        extra: false,
      },
      {
        duel: 3,
        red: named('Chloé', 3),
        blue: named('Zoé', 3),
        redScore: 5,
        blueScore: 4,
        winner: 'red',
        lost: null,
        extra: false,
      },
    ]);
  });

  it('in duel order, whatever the order of the closed duels', () => {
    const list = duelListOf([...THREE].reverse(), ROWS, TEAMS, POOL);

    expect(list.map((entry) => entry.duel)).toEqual([1, 2, 3]);
  });

  it('after "Wrong Fighter" in duel 2, duel 2 is the later Fighter’s', () => {
    const rows = [...ROWS, pick(LYON, 2, 3, 'David')];

    expect(duelListOf(THREE, rows, TEAMS, POOL)[1]?.red).toEqual(named('David', 3));
  });

  it('a duel lost at 3–3: its board, its winner the other side, `lost` the loser', () => {
    const list = duelListOf([closed(1, 3, 3, 'blue', 'duel_lost')], ROWS, TEAMS, POOL);

    expect(list[0]).toMatchObject({ redScore: 3, blueScore: 3, winner: 'blue', lost: 'red' });
  });

  it('nobody came for either: a drawn duel lost by both', () => {
    const list = duelListOf([closed(1, 0, 0, null, 'duel_lost')], [], TEAMS, POOL);

    expect(list[0]).toMatchObject({ winner: null, lost: 'both' });
  });

  it('a duel ended otherwise is lost by nobody, drawn included', () => {
    const list = duelListOf([closed(1, 4, 4, null)], ROWS, TEAMS, POOL);

    expect(list[0]).toMatchObject({ winner: null, lost: null });
  });

  it('Lille names nobody: duel 2 is its seat 2, with no name (ruling 723)', () => {
    const teams = { red: TEAMS.red, blue: { id: LILLE, size: 3 } };

    expect(duelListOf(THREE, ROWS, teams, POOL)[1]?.blue).toEqual({
      name: null,
      position: 2,
      removed: false,
    });
  });

  it('Lille has 3 seats for 4 duels, 2–2, then the extra duel: duels 4 and 5 have no number', () => {
    const five = [...THREE, closed(4, 2, 5, 'blue'), closed(5, 5, 3, 'red')];
    const teams = { red: TEAMS.red, blue: { id: LILLE, size: 3 } };

    const list = duelListOf(five, ROWS, teams, BRACKET_OF_4);

    expect(list.map((entry) => [entry.duel, entry.blue, entry.extra])).toEqual([
      [1, { name: null, position: 1, removed: false }, false],
      [2, { name: null, position: 2, removed: false }, false],
      [3, { name: null, position: 3, removed: false }, false],
      [4, NO_NUMBER, false],
      [5, NO_NUMBER, true],
    ]);
  });

  it('the extra duel has no number even within the seats', () => {
    const teams = { red: TEAMS.red, blue: { id: LILLE, size: 5 } };
    const five = [...THREE, closed(4, 2, 5, 'blue'), closed(5, 5, 3, 'red')];

    const list = duelListOf(five, ROWS, teams, BRACKET_OF_4);

    expect(list.map((entry) => entry.blue?.position)).toEqual([1, 2, 3, 4, null]);
  });

  it('after a colour swap each pair follows its team', () => {
    // 0297 swaps each closed duel's scores and winner; the line-up rows are by team.
    const swapped = [closed(1, 2, 5, 'blue'), closed(2, 5, 3, 'red'), closed(3, 4, 5, 'blue')];
    const teams = { red: TEAMS.blue, blue: TEAMS.red };

    expect(duelListOf(swapped, ROWS, teams, POOL)[0]).toMatchObject({
      red: named('Xavier', 1),
      blue: named('Anna', 1),
      redScore: 2,
      blueScore: 5,
      winner: 'blue',
    });
  });

  it('a side the reader knows no team of has no Fighter', () => {
    expect(duelListOf(THREE, ROWS, { red: TEAMS.red, blue: null }, POOL)[0]?.blue).toBeNull();
  });

  it('names a Fighter by her name and number only, never by an id', () => {
    expect(Object.keys(duelListOf(THREE, ROWS, TEAMS, POOL)[0]?.red ?? {}).sort()).toEqual([
      'name',
      'position',
      'removed',
    ]);
  });
});

/**
 * The one reader of a stored closed duel (`matches.rounds_json`, the TV payload's `roundsJson`):
 * the pad and the TV read a row by one rule (slice 6 plan, correction 13).
 */
describe('closedDuelsOf', () => {
  it('reads each row with a round number, in order of round', () => {
    const raw = [closed(2, 3, 5, 'blue', 'duel_lost'), closed(1, 5, 2, 'red')];
    expect(closedDuelsOf(raw)).toEqual([
      closed(1, 5, 2, 'red'),
      closed(2, 3, 5, 'blue', 'duel_lost'),
    ]);
  });

  it('leaves out a damaged row: no round number, no object', () => {
    const raw = [null, 7, 'duel', { round: '2', redScore: 5 }, {}, closed(1, 5, 2, 'red')];
    expect(closedDuelsOf(raw)).toEqual([closed(1, 5, 2, 'red')]);
  });

  it('reads a missing score as 0, and a row with no reason as none', () => {
    expect(closedDuelsOf([{ round: 1, blueScore: 2, winnerColor: 'blue' }])).toEqual([
      closed(1, 0, 2, 'blue', null),
    ]);
  });

  it('reads a winner of another value as nobody, and a reason that is no string as none', () => {
    const raw = [{ round: 1, redScore: 3, blueScore: '4', winnerColor: 'green', endReason: 7 }];
    expect(closedDuelsOf(raw)).toEqual([closed(1, 3, 0, null, null)]);
  });

  it('reads nothing from a value that is no list', () => {
    for (const raw of [null, undefined, {}, 'rounds']) expect(closedDuelsOf(raw)).toEqual([]);
  });
});
