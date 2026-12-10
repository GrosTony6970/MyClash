/**
 * The weapon per number on the pad (slice 7c; rulings 1282, 1334; Calls 64, 66): the bout read
 * carries the Tournament's list, a picker's side holds it, and each entry shows the label of the
 * number it goes on as (`numberFor`), never the leaving Fighter's number nor the duel's. The label
 * decides nothing: the picks, the writes and the Order entered are the same with and without it.
 *
 * Lyon: Anna 1, Ben 2, Chloé 3, Dan a Reserve. Paris: Xavier 1, Yann 2, Zoé 3. The list: 1
 * Longsword, 2 Rapier, 3 Sabre.
 */
import type { BoutTeam, DeclaredOrders } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import type { UnionRow } from '../offline/kept-lineups';
import { boutOf, withHeldMembers, type BoutRow, type BoutSummary } from './bout-read';
import { entryMarkOf } from './entry-mark';
import {
  changesOf,
  isAnswered,
  questionOf,
  writesOf,
  type SideQuestion,
  type WhoStartsOccasion,
  type WhoStartsQuestion,
} from './fighter-picker';
import { row, summary } from './piste-read.fixtures';

const LABELS = ['Longsword', 'Rapier', 'Sabre'];
const LYON = 'team-lyon';
const PARIS = 'team-paris';
const START: WhoStartsOccasion = { kind: 'start' };
const duel = (n: number): WhoStartsOccasion => ({ kind: 'duel', duel: n, rounds: 3 });

const member = (name: string, position: number | null) => ({
  teamSlotId: `slot-${name}`,
  position,
  name,
});
const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Chloé', 3), member('Dan', null)],
};
/** Lyon at "Who starts?": seat 3 has no name yet. */
const LYON_GAP: BoutTeam = {
  size: 3,
  members: [member('Anna', 1), member('Ben', 2), member('Dan', null)],
};
const PARIS_TEAM: BoutTeam = {
  size: 3,
  members: [member('Xavier', 1), member('Yann', 2), member('Zoé', 3)],
};

const bout = (seatWeapons: string[] | undefined, redTeam = LYON_TEAM): MatchInfo => ({
  ...TEAM_BOUT,
  redTeam,
  blueTeam: PARIS_TEAM,
  ...(seatWeapons === undefined ? {} : { seatWeapons }),
});

let turn = 0;
/** A row of Lyon's line-up: `name` goes on as `position`. */
const on = (name: string, position: number, duel?: number): UnionRow => ({
  teamId: LYON,
  turn: ++turn,
  position,
  teamSlotId: `slot-${name}`,
  name,
  removed: false,
  occurredAt: new Date(Date.parse('2026-12-10T10:00:00.000Z') + turn * 1000).toISOString(),
  voided: false,
  ...(duel === undefined ? {} : { duel }),
});

/** Lyon's Order: Chloé, Anna, Ben (numbers 3, 1, 2). Paris enters none. */
const LYON_ORDER: DeclaredOrders = {
  clientUuid: 'pair',
  recordedAt: '2026-12-10T09:00:00.000Z',
  teams: [
    {
      teamId: LYON,
      places: [
        { position: 3, teamSlotId: 'slot-Chloé', name: 'Chloé', removed: false },
        { position: 1, teamSlotId: 'slot-Anna', name: 'Anna', removed: false },
        { position: 2, teamSlotId: 'slot-Ben', name: 'Ben', removed: false },
      ],
    },
  ],
};

const sideOf = (question: WhoStartsQuestion | null, corner: 'red' | 'blue'): SideQuestion =>
  question!.sides.find((side) => side.corner === corner)!;
/** The mark of the entry `key` on that side: the number it goes on as and that number's label. */
const markOf = (side: SideQuestion, key: string) =>
  entryMarkOf(
    side,
    side.entries.find((entry) => entry.key === key)!,
  );

const TEAM_ROW = row('m1', {
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: LYON,
  blue_team_id: PARIS,
}) as unknown as BoutRow;
const SUMMARY = {
  ...summary('m1'),
  redTeam: LYON_TEAM,
  blueTeam: PARIS_TEAM,
} as unknown as BoutSummary;

describe('the bout read carries the list (Call 66)', () => {
  it('a summary with the list gives it', () => {
    expect(boutOf(TEAM_ROW, { ...SUMMARY, seatWeapons: LABELS }).seatWeapons).toEqual(LABELS);
  });

  it('a summary without the field (no label, or a server before 7c) says none: []', () => {
    expect(boutOf(TEAM_ROW, SUMMARY).seatWeapons).toEqual([]);
  });

  it('no summary does not know: undefined', () => {
    expect(boutOf(TEAM_ROW, null).seatWeapons).toBeUndefined();
  });

  it('an answer with no summary keeps the held list', () => {
    const held = boutOf(TEAM_ROW, { ...SUMMARY, seatWeapons: LABELS });

    expect(withHeldMembers(boutOf(TEAM_ROW, null), held).seatWeapons).toEqual(LABELS);
  });

  // Marc removed the labels: the next summary says none, and the tablet shows none.
  it('an answer whose summary has no field clears a held list', () => {
    const held = boutOf(TEAM_ROW, { ...SUMMARY, seatWeapons: LABELS });

    expect(withHeldMembers(boutOf(TEAM_ROW, SUMMARY), held).seatWeapons).toEqual([]);
  });
});

describe("a picker's side holds the list", () => {
  it('only when the list holds a label', () => {
    expect(sideOf(questionOf(bout(LABELS), [], START, {}, null), 'red').weapons).toEqual(LABELS);
    for (const none of [[], undefined]) {
      const side = sideOf(questionOf(bout(none), [], START, {}, null), 'red');
      expect('weapons' in side).toBe(false);
    }
  });

  it('"Who starts?": a seat its own number\'s; a Reserve with no number yet the one she takes', () => {
    const side = sideOf(questionOf(bout(LABELS, LYON_GAP), [], START, {}, null), 'red');

    expect(markOf(side, 'seat-1')).toEqual({ number: 1, weapon: 'Longsword', column: true });
    expect(markOf(side, 'reserve-slot-Dan')).toEqual({
      number: 1,
      weapon: 'Longsword',
      column: true,
    });
    expect(markOf(side, 'seat-3')).toEqual({ number: 3, weapon: 'Sabre', column: true });
  });

  // Ruling 1282: Dan took 1 for Anna, Anna came back, Ben (2) is on. Dan keeps 1, and its label.
  it('"Change fighter": a Reserve shows the number she first took, not the leaving one', () => {
    turn = 0;
    const rows = [on('Anna', 1), on('Dan', 1), on('Anna', 1), on('Ben', 2)];
    const change: WhoStartsOccasion = { kind: 'change', corner: 'red' };
    const side = sideOf(questionOf(bout(LABELS), rows, change, {}, null), 'red');

    expect(side.number, 'the leaving number').toBe(2);
    expect(markOf(side, 'reserve-slot-Dan')).toEqual({
      number: 1,
      weapon: 'Longsword',
      column: true,
    });
  });

  // Call 64: duel 1 is fought under place 1's number of each team's own Order.
  it('"Who fights?" with an Order: the number of the Order\'s place, per team', () => {
    const question = questionOf(bout(LABELS), [], duel(1), {}, LYON_ORDER);
    const lyon = sideOf(question, 'red');
    const paris = sideOf(question, 'blue');

    expect(lyon.chosen).toBe('seat-3');
    expect(markOf(lyon, 'seat-3')).toEqual({ number: 3, weapon: 'Sabre', column: true });
    expect(markOf(lyon, 'reserve-slot-Dan')).toEqual({ number: 3, weapon: 'Sabre', column: true });
    expect(paris.chosen).toBe('seat-1');
    expect(markOf(paris, 'seat-1')).toEqual({ number: 1, weapon: 'Longsword', column: true });
  });
});

describe('the label decides nothing', () => {
  const asked: [string, WhoStartsOccasion, DeclaredOrders | null][] = [
    ['the Start', START, null],
    ['a duel with an Order', duel(1), LYON_ORDER],
    ['a change', { kind: 'change', corner: 'red' }, null],
  ];

  it.each(asked)(
    '%s: the same picks, writes and answer with and without the list',
    (_, occasion, orders) => {
      const rows = occasion.kind === 'change' ? [on('Anna', 1)] : [];
      const labelled = questionOf(bout(LABELS), rows, occasion, {}, orders)!;
      const bare = questionOf(bout(undefined), rows, occasion, {}, orders)!;
      for (const side of labelled.sides) expect(side.weapons).toEqual(LABELS);
      expect(bare.sides.some((side) => 'weapons' in side)).toBe(false);

      for (const picks of [{ red: 'reserve-slot-Dan', blue: 'seat-2' }, { red: 'seat-2' }, {}]) {
        expect(writesOf(labelled, picks)).toEqual(writesOf(bare, picks));
        expect(changesOf(labelled, picks)).toEqual(changesOf(bare, picks));
        expect(isAnswered(labelled, picks)).toBe(isAnswered(bare, picks));
      }
    },
  );
});
