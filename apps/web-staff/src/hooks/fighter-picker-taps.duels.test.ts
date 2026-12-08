/**
 * "Who fights?" on the tablet (slice 6, calls 28 and 42; correction 6; race 6b-3): what a duel's
 * Start reads and what its Confirm writes, with no network. Every Start of a duel bout asks, also
 * with a declared pair (no silent place 1); Confirm writes each side's row of the duel, then the
 * press; a reload between the rows and the press writes no second row.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { numberFor, type WhoStartsOccasion, type WhoStartsQuestion } from '../lib/fighter-picker';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { keepOrdersIn } from '../offline/kept-orders';
import { queueLineup } from '../offline/lineup-queue';
import { markSkip } from '../offline/orders-draft';
import { queuePress, queueRoundPress } from '../offline/press-queue';
import { BLIND, KEPT_PAIR } from './blind-orders.fixtures';
import { answerThen, askThen, type Proceed } from './fighter-picker-taps';
import { TEAM_BOUT, lineupRow, questionOnly } from './who-starts.fixtures';

const BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };
const pressStart = () =>
  queuePress({ matchId: 'm1', action: 'start', bout: BOUT, networkStatus: 'offline' });
const pressDuel2 = () =>
  queueRoundPress({ matchId: 'm1', action: 'advance', round: 2, bout: BOUT });

const DUEL_1 = { kind: 'duel', duel: 1, rounds: 3 } as const;
const DUEL_2 = { kind: 'duel', duel: 2, rounds: 3 } as const;
const EXTRA = { kind: 'duel', duel: 4, rounds: 3 } as const;

/** The bout's queue, in order: `lineup team-lyon 1 3 slot-chloe duel 1`, `press start`. */
async function queue(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) => {
    if (row.kind !== 'lineup') return `${row.kind} ${row.pressAction ?? row.roundAction}`;
    const { teamId, turn, position, teamSlotId, duel } = row.lineup!;
    return `lineup ${teamId} ${turn} ${position} ${teamSlotId} duel ${duel ?? '-'}`;
  });
}

/** Asks as the screen does: the question only (a Start from the pair or the blind entry fails). */
async function ask(
  match: MatchInfo,
  occasion: WhoStartsOccasion,
  proceed: () => Promise<unknown>,
): Promise<WhoStartsQuestion | null> {
  let opened: WhoStartsQuestion | null = null;
  await askThen(
    match,
    occasion,
    proceed,
    questionOnly((question) => {
      opened = question;
    }),
  );
  return opened;
}

/** The pick each side opens on. */
const chosenOf = (question: WhoStartsQuestion) =>
  Object.fromEntries(question.sides.map((side) => [side.corner, side.chosen]));

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear(), db.synced.clear()]);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Start of a duel bout', () => {
  it('with a declared pair, asks on place 1; Confirm queues both duel-1 rows, then the Start', async () => {
    await keepOrdersIn('m1', KEPT_PAIR, Date.now());

    const question = await ask(BLIND, DUEL_1, pressStart);

    // Place 1 of each Order: Chloé (3) against Zoé (3), chosen, nothing written yet.
    expect(chosenOf(question!)).toEqual({ red: 'seat-3', blue: 'seat-3' });
    expect(await queue()).toEqual([]);
    const written = await answerThen(BLIND, question!, chosenOf(question!), pressStart, null);
    expect(written).toBe('saved');
    expect(await queue()).toEqual([
      'lineup team-lyon 1 3 slot-chloe duel 1',
      'lineup team-paris 1 3 slot-zoe duel 1',
      'press start',
    ]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('a pair clears "Start without orders" (Call 9): the Start queues no skip', async () => {
    // "Start without orders" was tapped, then Cancel; another tablet's pair reached this one.
    await markSkip('m1');
    await keepOrdersIn('m1', KEPT_PAIR, Date.now());

    // Confirm runs the press the question is opened with, as the screen's picker does.
    let opened: { question: WhoStartsQuestion; proceed: Proceed } | null = null;
    await askThen(
      BLIND,
      DUEL_1,
      pressStart,
      questionOnly((question, proceed) => {
        opened = { question, proceed };
      }),
    );
    const { question, proceed } = opened!;
    await answerThen(BLIND, question, chosenOf(question), proceed, null);

    expect(await queue()).toEqual([
      'lineup team-lyon 1 3 slot-chloe duel 1',
      'lineup team-paris 1 3 slot-zoe duel 1',
      'press start',
    ]);
  });
});

describe('the extra duel', () => {
  it('a Reserve is shown the number written: Chloé, who took 3 in duel 3, goes on as 3', async () => {
    await keepList('m1', 'lineups', [
      lineupRow({ duel: 1 }),
      lineupRow({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: 2 }),
    ]);
    // Chloé took duel 3 on this tablet, as 3; no hit, no Start since: a pick of duel 3 now would
    // rewrite it. A pick of the extra duel does not (B2a), so it stands on it.
    await queueLineup({
      matchId: 'm1',
      bout: BOUT,
      teamIds: ['team-lyon', 'team-paris'],
      pick: {
        teamId: 'team-lyon',
        teamName: 'Lyon',
        position: null,
        teamSlotId: 'slot-chloe',
        name: 'Chloé',
        duel: 3,
        rounds: 3,
      },
    });

    const question = await ask(TEAM_BOUT, EXTRA, pressDuel2);
    const lyon = question!.sides.find((side) => side.corner === 'red')!;
    const chloe = lyon.entries.find((entry) => entry.teamSlotId === 'slot-chloe')!;
    expect(numberFor(lyon, chloe)).toBe(3);
    await answerThen(TEAM_BOUT, question!, { red: chloe.key, blue: 'seat-1' }, pressDuel2, null);
    expect((await queue()).filter((row) => row.includes('slot-chloe'))).toEqual([
      'lineup team-lyon 3 3 slot-chloe duel 3',
      'lineup team-lyon 4 3 slot-chloe duel 4',
    ]);
  });
});

describe('"Start duel 3"', () => {
  it("a Reserve is shown the number written: Dan takes duel 3 as 3, not the Order's 2", async () => {
    // Lyon's Order names Dan at number 2; Anna fought duel 1, Ben duel 2.
    const lyon = KEPT_PAIR.teams[0]!;
    const places = [
      { position: 1, teamSlotId: 'slot-anna', name: 'Anna', removed: false },
      { position: 2, teamSlotId: 'slot-dan', name: 'Dan', removed: false },
      { position: 3, teamSlotId: 'slot-chloe', name: 'Chloé', removed: false },
    ];
    const pair = { ...KEPT_PAIR, teams: [{ ...lyon, places }, KEPT_PAIR.teams[1]!] };
    await keepOrdersIn('m1', pair, Date.now());
    await keepList('m1', 'lineups', [
      lineupRow({ duel: 1 }),
      lineupRow({ id: 'lu-2', turn: 2, position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: 2 }),
    ]);

    const question = await ask(BLIND, { kind: 'duel', duel: 3, rounds: 3 }, pressDuel2);
    const red = question!.sides.find((side) => side.corner === 'red')!;
    const dan = red.entries.find((entry) => entry.teamSlotId === 'slot-dan')!;
    expect(numberFor(red, dan)).toBe(3);
    await answerThen(BLIND, question!, { red: dan.key, blue: 'seat-3' }, pressDuel2, null);

    expect((await queue()).filter((row) => row.includes('slot-dan'))).toEqual([
      'lineup team-lyon 3 3 slot-dan duel 3',
    ]);
  });
});

describe('"Start duel 2"', () => {
  it('Ben already on is written again, as the row of duel 2', async () => {
    // Ben's row names no duel (a pad of before slice 6): he is on, and fought no duel.
    await keepList('m1', 'lineups', [
      lineupRow({ position: 2, teamSlotId: 'slot-ben', name: 'Ben', duel: null }),
    ]);

    const question = await ask(TEAM_BOUT, DUEL_2, pressDuel2);
    expect(chosenOf(question!).red).toBe('seat-2');
    await answerThen(TEAM_BOUT, question!, { red: 'seat-2', blue: 'seat-1' }, pressDuel2, null);

    expect(await queue()).toEqual([
      'lineup team-lyon 2 2 slot-ben duel 2',
      'lineup team-paris 1 1 slot-marc duel 2',
      'round advance',
    ]);
  });

  it('a reload between the rows and the press: the same picks, no second row, then the advance', async () => {
    await keepList('m1', 'lineups', [
      lineupRow({ duel: 1 }),
      lineupRow({
        id: 'lu-2',
        teamId: 'team-paris',
        teamSlotId: 'slot-marc',
        name: 'Marc',
        duel: 1,
      }),
    ]);
    const first = await ask(TEAM_BOUT, DUEL_2, pressDuel2);
    // Marc fought duel 1 and Paris has no one else: its seat 2, no member, fights duel 2.
    const picks = { red: 'seat-2', blue: 'seat-2' };
    // The tablet dies after Confirm's rows, before its press.
    await answerThen(TEAM_BOUT, first!, picks, () => undefined, null);
    const rows = await queue();

    const again = await ask(TEAM_BOUT, DUEL_2, pressDuel2);
    expect(chosenOf(again!)).toEqual(picks);
    await answerThen(TEAM_BOUT, again!, chosenOf(again!), pressDuel2, null);

    expect(await queue()).toEqual([...rows, 'round advance']);
    expect(rows).toEqual([
      'lineup team-lyon 2 2 slot-ben duel 2',
      'lineup team-paris 2 2 null duel 2',
    ]);
  });
});
