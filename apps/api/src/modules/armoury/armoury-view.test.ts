import { describe, expect, it } from 'vitest';
import { callViewOf } from './armoury-view';
import { BOUT, BOUT2, CALL, DIJON, link, LYON, roster, rollRow } from './armoury.fixtures';

/** The call as the Armoury page reads it (armoury plan, Task 3.3; Review Focus 2; ruling 1423). */
const CALL_ROW = { id: CALL, started_at: '2026-12-17T10:00:00Z', closed_at: null };
const ROSTERS = [
  roster(LYON, 'Lyon A', [{ position: 2, name: 'Anna Martin' }]),
  roster(DIJON, 'Dijon B'),
];
const STOCK = [{ name: 'Rapier', count: 2 }];

describe('callViewOf', () => {
  it('gives a seat to every number of both teams, a name only where one is', () => {
    const view = callViewOf(CALL_ROW, [link()], [], [], ROSTERS, STOCK);
    expect(view.seats.map((s) => [s.teamName, s.number, s.memberName])).toEqual([
      ['Lyon A', 1, null],
      ['Lyon A', 2, 'Anna Martin'],
      ['Lyon A', 3, null],
      ['Dijon B', 1, null],
      ['Dijon B', 2, null],
      ['Dijon B', 3, null],
    ]);
    expect(view.seats.map((s) => s.order)).toEqual([1, 2, 3, 21, 22, 23]);
    expect(view.seats[1]).toMatchObject({ key: `${BOUT}:${LYON}:2`, weapon: null, initiative: [] });
    expect(view.stock).toEqual(STOCK);
  });

  it('gives no seat to a bout taken out of the call, but lists it as replaced', () => {
    const view = callViewOf(CALL_ROW, [link(BOUT), link(BOUT2, true)], [], [], ROSTERS, STOCK);
    expect(new Set(view.seats.map((s) => s.matchId))).toEqual(new Set([BOUT]));
    expect(view.bouts.map((b) => [b.matchId, b.replaced])).toEqual([
      [BOUT, false],
      [BOUT2, true],
    ]);
  });

  it('counts the rolls as seen, reads the initiative in roll order through its latest fix, and the live weapon', () => {
    const rolls = [
      rollRow(1, { face: 14 }),
      rollRow(2, { team_id: DIJON, number: 1, face: 9 }),
      rollRow(3, { face: 11 }),
      rollRow(4, { kind: 'initiative_fix', fixes_seq: 1, face: 17, typed: true }),
      rollRow(5, { kind: 'initiative_fix', fixes_seq: 1, face: 16, typed: true }),
      rollRow(6, { kind: 'weapon', face: 1, faces: 1, weapon: 'Rapier' }),
    ];
    const weapons = [{ match_id: BOUT, team_id: LYON, number: 2, weapon: 'Rapier' }];
    const view = callViewOf(CALL_ROW, [link()], [...rolls].reverse(), weapons, ROSTERS, STOCK);
    expect(view.seen).toBe(6);
    const anna = view.seats.find((s) => s.memberName === 'Anna Martin')!;
    expect(anna.initiative).toEqual([16, 11]);
    expect(anna.weapon).toBe('Rapier');
    expect(view.rolls.map((r) => r.seq)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('shows an empty stock when the Armoury was switched off', () => {
    expect(callViewOf(CALL_ROW, [link()], [], [], ROSTERS, null).stock).toEqual([]);
  });
});
