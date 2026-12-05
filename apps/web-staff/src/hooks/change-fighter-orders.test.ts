/**
 * "Change fighter" with the bout's declared pair (slice 5, T9; Calls 11, 25, 32): "next" and a
 * Reserve's number follow the Order this tablet holds, queued or kept (`ordersIn`), in the preview
 * and in the write alike, and only while the pair's two teams are the bout's two teams. A hit's
 * Fighter is never edited afterwards (ruling 1178): the number written at Confirm is the one that
 * counts, so each number case asserts the queued row. All of it with no network.
 *
 * Lyon (red): Anna 1, Ben 2, Chloé 3, Dan a Reserve. Anna is on.
 */
import 'fake-indexeddb/auto';
import Dexie, { type Transaction } from 'dexie';
import type { DeclaredOrders } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { numberFor, type WhoStartsQuestion } from '../lib/fighter-picker';
import { db, type LineupChange, type OrderTeamEntry } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { keepOrdersIn } from '../offline/kept-orders';
import { addOrders } from '../offline/sync.orders.fixtures';
import { answerThen, askThen } from './useFighterPicker';
import { TEAM_BOUT, lineupRow, questionOnly } from './who-starts.fixtures';

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const NICE = 'team-nice';
const CHANGE_RED = { kind: 'change', corner: 'red' } as const;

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
/** The same bout after a re-fill: Nice in Paris's place, and no read since. */
const REFILLED: MatchInfo = { ...BOUT, blueTeamId: NICE, blueFighterName: 'Nice' };

type Place = OrderTeamEntry['places'][number];
const at = (position: number, teamSlotId: string | null, name: string | null): Place => ({
  position,
  teamSlotId,
  name,
});
/** Lyon declares Anna 1, Chloé 3, Dan at 2: after Anna comes Chloé (place 2), never Ben. */
const CHLOE_NEXT = [
  at(1, 'slot-anna', 'Anna'),
  at(3, 'slot-chloe', 'Chloé'),
  at(2, 'slot-dan', 'Dan'),
];
/** Lyon declares the Slot order: after Anna comes Ben. */
const BEN_NEXT = [
  at(1, 'slot-anna', 'Anna'),
  at(2, 'slot-ben', 'Ben'),
  at(3, 'slot-chloe', 'Chloé'),
];
const PARIS_PLACES = [at(1, 'slot-marc', 'Marc'), at(2, null, null), at(3, null, null)];

const teamsOf = (lyon: Place[], other: string) => [
  { teamId: LYON, teamName: 'Lyon', places: lyon },
  { teamId: other, teamName: 'Paris', places: PARIS_PLACES },
];

/** The pair queued on this tablet (both entered here, not sent yet), and the pair it replaces. */
const queuePair = (lyon: Place[], other = PARIS, replaces: string | null = null) =>
  addOrders({ teams: teamsOf(lyon, other), replaces });

/** The pair as the server answered it. */
const declared = (lyon: Place[], other = PARIS): DeclaredOrders => ({
  clientUuid: 'kept-pair',
  recordedAt: '2026-12-05T09:58:00.000Z',
  teams: teamsOf(lyon, other).map(({ teamId, places }) => ({
    teamId,
    places: places.map((place) => ({ ...place, removed: false })),
  })),
});

/** The server's pair, kept by a read asked at `askedAt`. */
const keepPair = (lyon: Place[], askedAt = 1_000, other = PARIS) =>
  keepOrdersIn('m1', declared(lyon, other), askedAt);

/** "Change fighter" for Lyon, opened as the screen opens it. */
async function ask(match = BOUT): Promise<WhoStartsQuestion> {
  let opened: WhoStartsQuestion | null = null;
  await askThen(
    match,
    CHANGE_RED,
    () => undefined,
    questionOnly((question) => {
      opened = question;
    }),
  );
  return opened!;
}

/** What the dialog opens on, and the number it shows for Dan. */
function shown(question: WhoStartsQuestion) {
  const side = question.sides[0];
  const dan = side.entries.find((entry) => entry.key === 'reserve-slot-dan')!;
  return { chosen: side.chosen, dan: numberFor(side, dan) };
}

/** Confirms `pick` on Lyon's side: the change of fighter the queue holds. */
async function confirm(
  question: WhoStartsQuestion,
  pick: string,
  match = BOUT,
): Promise<LineupChange | undefined> {
  expect(await answerThen(match, question, { red: pick }, () => undefined, null)).toBe('saved');
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.find((row) => row.kind === 'lineup')?.lineup;
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.rejected.clear(), db.synced.clear()]);
  await keepList('m1', 'lineups', [lineupRow()]);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('"next" on "Change fighter" follows the declared pair', () => {
  it('with no pair: the Slot order, Ben', async () => {
    expect(shown(await ask())).toEqual({ chosen: 'seat-2', dan: 1 });
  });

  it('a kept pair: place 2, Chloé', async () => {
    await keepPair(CHLOE_NEXT);
    expect(shown(await ask())).toEqual({ chosen: 'seat-3', dan: 2 });
  });

  it('a queued pair: the same', async () => {
    await queuePair(CHLOE_NEXT);
    expect(shown(await ask())).toEqual({ chosen: 'seat-3', dan: 2 });
  });

  it('an "Enter again" pair queued here wins over the kept pair it replaces', async () => {
    await keepPair(BEN_NEXT);
    await queuePair(CHLOE_NEXT, PARIS, 'kept-pair');
    expect(shown(await ask())).toEqual({ chosen: 'seat-3', dan: 2 });
  });

  // T9 review P2-1: another tablet's pair reached the server first; this tablet's own first pair
  // will be refused (ruling 1255). The written number follows the server's (ruling 1178).
  it('a first pair queued here loses to the kept one: Dan is written as the server’s pair says', async () => {
    await keepPair(CHLOE_NEXT);
    await queuePair(BEN_NEXT);
    const question = await ask();
    expect(shown(question)).toEqual({ chosen: 'seat-3', dan: 2 });

    const written = await confirm(question, 'reserve-slot-dan');

    expect(written).toMatchObject({ teamSlotId: 'slot-dan', position: 2, turn: 2 });
  });

  it('a kept pair erased by a later read’s null (a re-fill that put the team back): the Slot order', async () => {
    await keepPair(CHLOE_NEXT, 1_000);
    await keepOrdersIn('m1', null, 2_000);
    // The screen's page state still carries the summary's old pair: no screen reads it (Call 25).
    const stale: MatchInfo = { ...BOUT, orders: declared(CHLOE_NEXT) };
    expect(shown(await ask(stale))).toEqual({ chosen: 'seat-2', dan: 1 });
  });
});

describe('a pair of another team (a re-fill since, no read yet) is not used', () => {
  it('kept', async () => {
    await keepPair(CHLOE_NEXT);
    expect(shown(await ask(REFILLED))).toEqual({ chosen: 'seat-2', dan: 1 });
  });

  it('queued', async () => {
    await queuePair(CHLOE_NEXT);
    expect(shown(await ask(REFILLED))).toEqual({ chosen: 'seat-2', dan: 1 });
  });

  it('the Reserve’s number written at Confirm ignores the order, as the preview does', async () => {
    await keepPair(CHLOE_NEXT);
    const question = await ask(REFILLED);
    expect(shown(question).dan).toBe(1);

    const written = await confirm(question, 'reserve-slot-dan', REFILLED);

    expect(written).toMatchObject({ teamId: LYON, teamSlotId: 'slot-dan', position: 1, turn: 2 });
  });
});

describe('the Reserve’s number written at Confirm', () => {
  it('Dan declared at 2, picked while Anna (1) leaves, is written as 2', async () => {
    await keepPair(CHLOE_NEXT);
    const question = await ask();
    expect(shown(question).dan).toBe(2);

    const written = await confirm(question, 'reserve-slot-dan');

    expect(written).toMatchObject({ teamId: LYON, teamSlotId: 'slot-dan', position: 2, turn: 2 });
  });

  // `useFighterPicker`'s docstring: the dialog's number is a preview, the queue decides as it
  // writes. A pair kept between the question and Confirm (a read, a send's answer) counts.
  it('the read and the write see one state: a pair kept after the question is the one written', async () => {
    const question = await ask();
    expect(shown(question).dan, 'no pair at the question').toBe(1);
    await keepPair(CHLOE_NEXT);
    const readIn: unknown[] = [];
    const addedIn: unknown[] = [];
    const get = db.reads.get.bind(db.reads);
    vi.spyOn(db.reads, 'get').mockImplementation(((key: string) => {
      if (key === 'orders/m1') readIn.push(Dexie.currentTransaction?.idbtrans);
      return get(key);
    }) as never);
    const added = (_key: unknown, _row: unknown, trans: Transaction) => {
      addedIn.push(trans.idbtrans);
    };
    db.outbox.hook('creating', added);
    let written: LineupChange | undefined;
    try {
      written = await confirm(question, 'reserve-slot-dan');
    } finally {
      db.outbox.hook('creating').unsubscribe(added);
    }

    expect(written).toMatchObject({ teamSlotId: 'slot-dan', position: 2 });
    expect(readIn).toHaveLength(1);
    expect(addedIn).toHaveLength(1);
    expect(readIn[0], 'the order is read in the transaction that adds the row').toBe(addedIn[0]);
  });
});
