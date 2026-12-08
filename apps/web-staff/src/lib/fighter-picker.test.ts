/**
 * "Who starts?" (slice 2b, call 7; rulings 1186, 1191, 1202): the list the dialog shows, what is
 * pre-chosen, and the pick an answer gives. Pure: the pad has no React test setup. The Dexie side
 * and the wiring are `who-starts.test.ts`; "Change fighter" is `change-fighter.test.ts`.
 */
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { describe, expect, it } from 'vitest';
import type { UnionRow } from '../offline/kept-lineups';
import {
  changesOf,
  isAnswered,
  numberFor,
  pickerEntries,
  pickerEntryLabel,
  questionOf,
  reserveMark,
  type WhoStartsQuestion,
} from './fighter-picker';
import { reserveNumberOf } from './reserve-number';
import {
  LYON_TEAM,
  ROUND_2,
  START,
  TEAM_BOUT,
  lineupRow as kept,
} from '../hooks/who-starts.fixtures';

const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

const redOf = (question: WhoStartsQuestion | null) =>
  question?.sides.find((side) => side.corner === 'red');

/**
 * Chloé's number on Lyon's side: as the dialog shows it, and as the queue writes it from the same
 * rows (`reserveNumberOf`; no change rewritten here, so the rows stood on are the union).
 */
function chloeNumber(question: WhoStartsQuestion, union: readonly UnionRow[]) {
  const side = redOf(question)!;
  const chloe = side.entries.find((entry) => entry.key === 'reserve-slot-chloe')!;
  return {
    shown: numberFor(side, chloe),
    written: reserveNumberOf(union, 'team-lyon', 'slot-chloe', null, null),
  };
}

describe('the list of a side', () => {
  it('lists seats 1..size, then the Reserves, marked', () => {
    const entries = pickerEntries(LYON_TEAM);

    expect(entries.map((entry) => [entry.seat, entry.name])).toEqual([
      [1, 'Anna'],
      [2, 'Ben'],
      [3, null],
      [null, 'Chloé'],
    ]);
    expect(reserveMark(1, en)).toBe('Reserve · goes on as number 1');
    expect(reserveMark(2, fr)).toBe('Remplaçant · entre au poste 2');
  });

  it('an empty seat reads "Fighter 3" (ruling 1179)', () => {
    const empty = pickerEntries(LYON_TEAM)[2]!;

    expect(pickerEntryLabel(empty, en)).toBe('Fighter 3');
    expect(pickerEntryLabel(empty, fr)).toBe('Combattant 3');
    expect(pickerEntryLabel(pickerEntries(LYON_TEAM)[0]!, en)).toBe('Anna');
  });
});

describe('who is asked at Start', () => {
  it('the named side only: a team with no named member is not asked', () => {
    const match = { ...TEAM_BOUT, blueTeam: { size: 3, members: [] } };

    expect(questionOf(match, [], START, {}, null)?.sides.map((side) => side.corner)).toEqual([
      'red',
    ]);
  });

  it('a side whose members are unknown (a first open whose summary failed) is not asked', () => {
    const redUnknown = { ...TEAM_BOUT, redTeam: 'unknown' as const };
    const bothUnknown = { ...redUnknown, blueTeam: 'unknown' as const };

    expect(questionOf(redUnknown, [], START, {}, null)?.sides.map((side) => side.corner)).toEqual([
      'blue',
    ]);
    expect(questionOf(bothUnknown, [], START, {}, null)).toBeNull();
  });

  it('an individual bout asks nothing', () => {
    const individual = { ...TEAM_BOUT, redTeamId: null, blueTeamId: null };

    expect(
      questionOf({ ...individual, redTeam: null, blueTeam: null }, [], START, {}, null),
    ).toBeNull();
  });

  it('seat 1 is pre-chosen, and a Reserve takes number 1', () => {
    const red = redOf(questionOf(TEAM_BOUT, [], START, {}, null));

    expect(red).toMatchObject({ teamId: 'team-lyon', teamName: 'Lyon', chosen: 'seat-1' });
    expect(red?.number).toBe(1);
  });

  it('a side that already has a line-up is not asked', () => {
    expect(
      questionOf(TEAM_BOUT, [kept()], START, {}, null)?.sides.map((side) => side.corner),
    ).toEqual(['blue']);
    const both = [kept(), kept({ id: 'lu-2', teamId: 'team-paris', teamSlotId: 'slot-marc' })];
    expect(questionOf(TEAM_BOUT, both, START, {}, null)).toBeNull();
  });

  it('a voided line-up is no line-up: the side is asked again', () => {
    expect(redOf(questionOf(TEAM_BOUT, [kept({ voided: true })], START, {}, null))?.chosen).toBe(
      'seat-1',
    );
  });
});

describe('the change a pick writes', () => {
  const question = questionOf(TEAM_BOUT, [], START, {}, null)!;

  it('waits until each asked side has a pick', () => {
    expect(isAnswered(question, { red: 'seat-1' })).toBe(false);
    expect(isAnswered(question, { red: 'seat-1', blue: 'seat-1' })).toBe(true);
  });

  // T6: the turn (and the rewrite) are decided by the queue as it writes (`lineup-turn.test.ts`).
  it('a seat takes its own number', () => {
    const changes = changesOf(question, { red: 'seat-3', blue: 'seat-1' });

    expect(changes).toEqual([
      {
        teamId: 'team-lyon',
        teamName: 'Lyon',
        position: 3,
        teamSlotId: null,
        name: null,
      },
      {
        teamId: 'team-paris',
        teamName: 'Paris',
        position: 1,
        teamSlotId: 'slot-marc',
        name: 'Marc',
      },
    ]);
  });

  // T10 fix round: the pick names WHO; the queue decides a Reserve's number as it writes.
  it('a Reserve takes the pre-chosen number (ruling 1191)', () => {
    const [lyon] = changesOf(question, { red: 'reserve-slot-chloe', blue: 'seat-1' });

    expect(lyon).toMatchObject({ position: null, teamSlotId: 'slot-chloe', name: 'Chloé' });
    expect(chloeNumber(question, [])).toEqual({ shown: 1, written: 1 });
  });
});

describe('"Start round N" (ruling 1186)', () => {
  it('asks every named side, pre-filled with who is on now', () => {
    const benOnAsTwo = kept({ position: 2, teamSlotId: 'slot-ben', name: 'Ben' });
    const red = redOf(questionOf(TEAM_BOUT, [benOnAsTwo], ROUND_2, {}, null));

    expect(red).toMatchObject({ chosen: 'seat-2', number: 2 });
  });

  it('a Reserve on is pre-chosen as herself, with her number', () => {
    const chloeAsTwo = kept({ position: 2, teamSlotId: 'slot-chloe', name: 'Chloé' });

    expect(redOf(questionOf(TEAM_BOUT, [chloeAsTwo], ROUND_2, {}, null))).toMatchObject({
      chosen: 'reserve-slot-chloe',
      number: 2,
    });
  });

  // T6: "the same Fighter writes nothing" is the queue's (`who-starts.test.ts`, round 2).
  it('another Fighter takes his seat; a Reserve takes the number of who is on', () => {
    const union = [kept()];
    const question = questionOf(TEAM_BOUT, union, ROUND_2, {}, null)!;

    const [ben] = changesOf(question, { red: 'seat-2', blue: 'seat-1' });
    expect(ben).toMatchObject({ teamId: 'team-lyon', position: 2, teamSlotId: 'slot-ben' });
    const [chloe] = changesOf(question, { red: 'reserve-slot-chloe', blue: 'seat-1' });
    expect(chloe).toMatchObject({ position: null, teamSlotId: 'slot-chloe' });
    expect(chloeNumber(question, union)).toEqual({ shown: 1, written: 1 });
  });

  // Ruling 1282: Chloé took number 1 for Anna in round 1; Ben (2) is on at "Start round 2".
  it('a Reserve who took a number in this Match goes on with it, not the number of who is on', () => {
    const union = [
      kept(),
      kept({ id: 'lu-2', turn: 2, teamSlotId: 'slot-chloe', name: 'Chloé' }),
      kept({ id: 'lu-3', turn: 3, position: 2, teamSlotId: 'slot-ben', name: 'Ben' }),
    ];
    const question = questionOf(TEAM_BOUT, union, ROUND_2, {}, null)!;

    expect(redOf(question)?.number, 'the number of who is on').toBe(2);
    expect(chloeNumber(question, union)).toEqual({ shown: 1, written: 1 });
  });

  // Ruling 1202: a relay started on a pad of before 2b reaches round 2 with no line-up.
  it('a side with no line-up opens empty: nothing pre-chosen; a Reserve takes number 1', () => {
    const question = questionOf(TEAM_BOUT, [], ROUND_2, {}, null)!;

    expect(question.sides.map((side) => [side.corner, side.chosen, side.number])).toEqual([
      ['red', null, 1],
      ['blue', null, 1],
    ]);
    expect(isAnswered(question, { red: undefined, blue: undefined })).toBe(false);
    expect(chloeNumber(question, [])).toEqual({ shown: 1, written: 1 });
  });
});
