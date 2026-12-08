/**
 * "Wrong Fighter" at a halt of a running duel (slice 6 B3; rulings 1309, 1243, 1178, 1187; call
 * 39). On a duel bout the button of its side asks that side alone: every member who has not
 * fought another regular duel (in the extra duel every member) but the Fighter on, nothing
 * pre-chosen; Confirm writes a change of the same duel, so the duel's pair moves and the hits keep
 * their stamps. On a relay bout the same button is "Change fighter", as before. All of it on the
 * tablet, with no network.
 *
 * Lyon: Anna 1, Ben 2, Chloé 3, David a Reserve. Paris: Xavier 1, Yann 2, Zoé 3. Lille: 3 seats,
 * no names. Three regular duels; duel 4 is the extra one.
 */
import 'fake-indexeddb/auto';
import { bestOfPlan } from '@myclash/types';
import { duelDefaultOf } from '@myclash/types/duels';
import type { BoutTeam } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { answerThen, askThen, changeOccasion } from '../hooks/fighter-picker-taps';
import { TEAM_BOUT, questionOnly } from '../hooks/who-starts.fixtures';
import { db } from '../offline/db';
import { readLineupUnion, type UnionRow } from '../offline/kept-lineups';
import { keepOrdersIn } from '../offline/kept-orders';
import { queueLineup } from '../offline/lineup-queue';
import { enqueue } from '../offline/outbox';
import {
  numberFor,
  pickerEntries,
  questionOf,
  type WhoStartsOccasion,
  type WhoStartsQuestion,
} from './fighter-picker';

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };

const member = (name: string, position: number | null) => ({
  teamSlotId: `slot-${name}`,
  position,
  name,
});
const LYON_TEAM: BoutTeam = {
  size: 3,
  members: [member('anna', 1), member('ben', 2), member('chloe', 3), member('david', null)],
};
const PARIS_TEAM: BoutTeam = {
  size: 3,
  members: [member('xavier', 1), member('yann', 2), member('zoe', 3)],
};
const LILLE_TEAM: BoutTeam = { size: 3, members: [] };

const bout = (blueTeam: BoutTeam, blueName = 'Paris'): MatchInfo => ({
  ...TEAM_BOUT,
  redTeam: LYON_TEAM,
  blueTeam,
  blueFighterName: blueName,
});
const LYON_PARIS = bout(PARIS_TEAM);

/** Three regular duels, fought all (a Pool's plan). */
const DUELS = { rounds: 3, fightAll: true, extra: false, duels: true };

const BASE = Date.parse('2026-12-08T10:00:00.000Z');
let turn = 0;
/** A row of `duel` for `teamId`, at its number. */
const row = (teamId: string, duel: number, position: number, name: string): UnionRow => ({
  teamId,
  turn: ++turn,
  position,
  teamSlotId: `slot-${name}`,
  name,
  removed: false,
  occurredAt: new Date(BASE + turn * 1000).toISOString(),
  voided: false,
  duel,
});

/** The official confirms `name` (at `position`) for Lyon's duel `duel`, on the tablet. */
const confirmFor = (duel: number, position: number, name: string) =>
  queueLineup({
    matchId: 'm1',
    bout: BOUT,
    teamIds: [LYON, PARIS],
    pick: {
      teamId: LYON,
      teamName: 'Lyon',
      position,
      teamSlotId: `slot-${name}`,
      name,
      duel,
      rounds: DUELS.rounds,
    },
  });

/** A clean hit by red, `seconds` after 10:00: its stamps are who is on at the tap. */
async function hit(seconds: number) {
  const id = await enqueue({
    clientUuid: crypto.randomUUID(),
    matchId: 'm1',
    sequence: 1,
    type: 'clean',
    occurredAt: new Date(Date.now() + seconds * 1000).toISOString(),
    firstStrikerColor: 'red',
    firstStrikeValue: 1,
    bout: BOUT,
    sides: { red: LYON, blue: PARIS },
  });
  return (await db.outbox.get(id))!;
}

/** Taps the red side's button at a halt of duel `round`, as the screen does: the question only. */
async function tapRed(round: number, plan = DUELS): Promise<WhoStartsQuestion | null> {
  const occasion = await changeOccasion(LYON_PARIS, null, 'red', { plan, round });
  let opened: WhoStartsQuestion | null = null;
  await askThen(
    LYON_PARIS,
    occasion,
    () => undefined,
    questionOnly((question) => {
      opened = question;
    }),
  );
  return opened;
}

const names = (question: WhoStartsQuestion | null) =>
  question?.sides[0]?.entries.map((entry) => entry.name);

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

describe('"Wrong Fighter" in duel 2', () => {
  it('Ben confirmed, a hit stamped Ben: Chloé and David listed, Anna and Ben not, nothing chosen', async () => {
    await confirmFor(1, 1, 'anna');
    await confirmFor(2, 2, 'ben');
    await hit(60);

    const question = await tapRed(2);

    expect(question?.occasion).toEqual({ kind: 'wrong', corner: 'red', duel: 2, rounds: 3 });
    expect(question?.sides.map((side) => side.corner)).toEqual(['red']);
    expect(names(question)).toEqual(['chloe', 'david']);
    expect(question?.sides[0]?.chosen).toBeNull();
  });

  it('Confirm → Chloé, a new turn of duel 2; duel 3 is then Ben’s; the hit still names Ben', async () => {
    await confirmFor(1, 1, 'anna');
    await confirmFor(2, 2, 'ben');
    const stamped = await hit(60);
    expect(stamped.redStamp).toEqual({ teamSlotId: 'slot-ben', position: 2 });
    const question = await tapRed(2);

    const written = await answerThen(LYON_PARIS, question!, { red: 'seat-3' }, () => {}, null);

    expect(written).toBe('saved');
    const lineups = (await db.outbox.orderBy('id').toArray()).filter((one) => one.lineup);
    expect(lineups.at(-1)?.lineup).toEqual({
      teamId: LYON,
      teamName: 'Lyon',
      position: 3,
      teamSlotId: 'slot-chloe',
      name: 'chloe',
      duel: 2,
      turn: 3,
      rewrites: null,
    });
    const union = await readLineupUnion('m1');
    expect(duelDefaultOf(LYON_TEAM, union, LYON, 3, null, 3)).toEqual({
      position: 2,
      teamSlotId: 'slot-ben',
    });
    // Ruling 1178: nothing is written on the hit.
    expect(await db.outbox.get(stamped.id!)).toEqual(stamped);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('before any hit or run, Chloé rewrites Ben’s pick of duel 2 (ruling 1187)', async () => {
    await confirmFor(1, 1, 'anna');
    const ben = await confirmFor(2, 2, 'ben');
    const question = await tapRed(2);

    await answerThen(LYON_PARIS, question!, { red: 'seat-3' }, () => {}, null);

    const lineups = (await db.outbox.orderBy('id').toArray()).filter((one) => one.lineup);
    expect(lineups.at(-1)?.lineup).toMatchObject({
      duel: 2,
      turn: 2,
      teamSlotId: 'slot-chloe',
      rewrites: ben!.clientUuid,
    });
  });
});

describe('"Wrong Fighter" in duel 3, with an Order that names David 2', () => {
  it("David is shown the number written: duel 3's 3, not the Order's 2", async () => {
    const place = (position: number, name: string) => ({
      position,
      teamSlotId: `slot-${name}`,
      name,
      removed: false,
    });
    const team = (teamId: string, names: string[]) => ({
      teamId,
      places: names.map((name, at) => place(at + 1, name)),
    });
    await keepOrdersIn(
      'm1',
      {
        clientUuid: 'pair',
        recordedAt: '2026-12-08T09:00:00.000Z',
        teams: [team(LYON, ['anna', 'david', 'chloe']), team(PARIS, ['xavier', 'yann', 'zoe'])],
      },
      Date.now(),
    );
    await confirmFor(1, 1, 'anna');
    await confirmFor(2, 2, 'ben');
    await confirmFor(3, 3, 'chloe');
    await hit(60);

    const question = await tapRed(3);
    const side = question!.sides[0]!;
    const david = side.entries.find((entry) => entry.teamSlotId === 'slot-david')!;
    expect(numberFor(side, david)).toBe(3);
    await answerThen(LYON_PARIS, question!, { red: david.key }, () => {}, null);

    const lineups = (await db.outbox.orderBy('id').toArray()).filter((one) => one.lineup);
    expect(lineups.at(-1)?.lineup).toMatchObject({
      teamSlotId: 'slot-david',
      duel: 3,
      position: 3,
    });
  });
});

describe('which members are listed', () => {
  const wrong = (corner: 'red' | 'blue', duel: number): WhoStartsOccasion => ({
    kind: 'wrong',
    corner,
    duel,
    rounds: 3,
  });

  it('the extra duel: every member but the Fighter on (call 39)', () => {
    const rows = [
      row(LYON, 1, 1, 'anna'),
      row(LYON, 2, 2, 'ben'),
      row(LYON, 3, 3, 'chloe'),
      row(LYON, 4, 2, 'david'),
    ];

    const question = questionOf(LYON_PARIS, rows, wrong('red', 4), {}, null);

    expect(names(question)).toEqual(['anna', 'ben', 'chloe']);
  });

  it('a duel with no line-up: every member, nothing chosen (ruling 1188)', () => {
    const question = questionOf(LYON_PARIS, [], wrong('red', 1), {}, null);

    expect(names(question)).toEqual(['anna', 'ben', 'chloe', 'david']);
    expect(question?.sides[0]?.chosen).toBeNull();
  });

  describe('call 47: Nantes, seat 2 empty, Hugo a Reserve', () => {
    const nantes: MatchInfo = {
      ...LYON_PARIS,
      redTeam: { size: 3, members: [member('emma', 1), member('gil', 3), member('hugo', null)] },
    };
    /** "Fighter 2", the seat with no member, at number 2 in `duel`. */
    const fighter2 = (duel: number): UnionRow => ({
      ...row(LYON, duel, 2, 'none'),
      teamSlotId: null,
      name: null,
    });
    const keys = (rows: UnionRow[], duel: number) =>
      questionOf(nantes, rows, wrong('red', duel), {}, null)?.sides[0]?.entries.map(
        (entry) => entry.key,
      );

    it('"Fighter 2" fought duel 2: duel 3 does not list it', () => {
      const rows = [row(LYON, 1, 1, 'emma'), fighter2(2), row(LYON, 3, 3, 'gil')];
      expect(keys(rows, 3)).toEqual(['reserve-slot-hugo']);
    });

    it('duel 2, Hugo on: "Fighter 2" is listed, it is its own duel', () => {
      const rows = [row(LYON, 1, 1, 'emma'), row(LYON, 2, 2, 'hugo')];
      expect(keys(rows, 2)).toEqual(['seat-2', 'seat-3']);
    });

    it('the extra duel lists it', () => {
      const rows = [
        row(LYON, 1, 1, 'emma'),
        fighter2(2),
        row(LYON, 3, 3, 'gil'),
        row(LYON, 4, 2, 'hugo'),
      ];
      expect(keys(rows, 4)).toEqual(['seat-1', 'seat-2', 'seat-3']);
    });
  });

  it('Lille, with no names, is never asked (ruling 723)', () => {
    expect(questionOf(bout(LILLE_TEAM, 'Lille'), [], wrong('blue', 1), {}, null)).toBeNull();
  });
});

describe('a relay bout', () => {
  it('its button is "Change fighter": the occasion is `change`, the list as today', async () => {
    const relay = bestOfPlan(1);
    // Anna on, a relay row: no duel.
    await queueLineup({
      matchId: 'm1',
      bout: BOUT,
      teamIds: [LYON, PARIS],
      pick: { teamId: LYON, teamName: 'Lyon', ...member('anna', 1) },
    });
    await hit(60);

    expect(await changeOccasion(LYON_PARIS, null, 'red', { plan: relay, round: 1 })).toEqual({
      kind: 'change',
      corner: 'red',
    });
    const question = await tapRed(1, relay);
    expect(question?.sides[0]?.entries).toEqual(pickerEntries(LYON_TEAM));
    // "Change fighter" proposes the next Fighter, Ben, on Anna's number.
    expect(question?.sides[0]).toMatchObject({ chosen: 'seat-2', number: 1 });
  });
});
