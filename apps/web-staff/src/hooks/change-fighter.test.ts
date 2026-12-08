/**
 * "Change fighter" (slice 2b, call 8; rulings 1188, 1204): one side's list at a halt, on the next
 * number; a seat takes its own number, a Reserve the leaving Fighter's, or the first number she took
 * in this Match (ruling 1282); live members only. The Dexie side runs with no network; the bout's
 * screen is pinned as text (no React test setup).
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeFighterLive,
  numberFor,
  questionOf,
  type WhoStartsQuestion,
} from '../lib/fighter-picker';
import { db } from '../offline/db';
import { keepList } from '../offline/kept-bout';
import { enqueue, markSynced } from '../offline/outbox';
import { queueRoundPress } from '../offline/press-queue';
import { BOUT } from '../offline/sync.press.fixtures';
import { answerThen, askThen } from './useFighterPicker';
import { LYON_TEAM, TEAM_BOUT, lineupRow, questionOnly } from './who-starts.fixtures';

const CHANGE_RED = { kind: 'change', corner: 'red' } as const;
const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

/** Lyon's turns as kept rows: each `[position, teamSlotId]` one turn more. */
const turns = (...on: Array<[number, string | null]>) =>
  on.map(([position, teamSlotId], index) =>
    lineupRow({
      id: `lu-${index + 1}`,
      turn: index + 1,
      position,
      teamSlotId,
      occurredAt: `2026-12-02T10:0${index}:00.000Z`,
      recordedAt: `2026-12-02T10:0${index}:00.000Z`,
    }),
  );

const lyonOf = (union: ReturnType<typeof turns>, match = TEAM_BOUT) =>
  questionOf(match, union, CHANGE_RED, {}, null)?.sides[0];

/** The changes in the queue, as `turn position teamSlotId`. */
async function queue(): Promise<string[]> {
  const rows = await db.outbox.orderBy('id').toArray();
  return rows.map((row) => `${row.lineup?.turn} ${row.lineup?.position} ${row.lineup?.teamSlotId}`);
}

/** Opens "Change fighter" for Lyon as the screen does, and confirms `pick`. */
async function changeTo(pick: string | null): Promise<WhoStartsQuestion> {
  let opened: WhoStartsQuestion | null = null;
  await askThen(
    TEAM_BOUT,
    CHANGE_RED,
    () => undefined,
    questionOnly((question) => {
      opened = question;
    }),
  );
  await answerThen(TEAM_BOUT, opened!, { red: pick }, () => undefined, null);
  return opened!;
}

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.reads.clear(), db.synced.clear()]);
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no network'))),
  );
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('when "Change fighter" is live', () => {
  it('only at a halt of a bout in play, never on a locked bout', () => {
    expect(changeFighterLive('paused', 'halted', false)).toBe(true);
    expect(changeFighterLive('running', 'running', false)).toBe(false);
    expect(changeFighterLive('scheduled', 'idle', false)).toBe(false);
    expect(changeFighterLive('completed', 'ended', false)).toBe(false);
    expect(changeFighterLive('paused', 'halted', true)).toBe(false);
  });

  it('asks its one side only, and only a team with a named member', () => {
    expect(
      questionOf(TEAM_BOUT, [], CHANGE_RED, {}, null)?.sides.map((side) => side.corner),
    ).toEqual(['red']);
    const noNames = { ...TEAM_BOUT, redTeam: { size: 3, members: [] } };
    expect(questionOf(noNames, [], CHANGE_RED, {}, null)).toBeNull();
  });
});

describe('what it proposes (call 8)', () => {
  it('the next number, and number 1 after the last', () => {
    expect(lyonOf(turns([1, 'slot-anna']))).toMatchObject({ chosen: 'seat-2', number: 1 });
    expect(lyonOf(turns([2, 'slot-ben']))?.chosen).toBe('seat-3');
    expect(lyonOf(turns([3, null]))?.chosen).toBe('seat-1');
  });

  it('the Reserve who took a number, with that number', () => {
    const side = lyonOf(turns([1, 'slot-anna'], [2, 'slot-chloe'], [3, null], [1, 'slot-anna']))!;

    expect(side.chosen).toBe('reserve-slot-chloe');
    const chloe = side.entries.find((entry) => entry.key === 'reserve-slot-chloe')!;
    expect(numberFor(side, chloe)).toBe(2);
  });

  it('a retired member: the Slot holder of that number, never her', () => {
    const withoutChloe = {
      ...TEAM_BOUT,
      redTeam: { ...LYON_TEAM, members: LYON_TEAM.members.slice(0, 2) },
    };
    const side = lyonOf(
      turns([1, 'slot-anna'], [2, 'slot-chloe'], [1, 'slot-anna']),
      withoutChloe,
    )!;

    expect(side.chosen).toBe('seat-2');
    expect(side.entries.map((entry) => entry.name)).not.toContain('Chloé');
  });

  it('nobody on (ruling 1204): nothing is pre-chosen, a Reserve takes number 1', () => {
    expect(lyonOf([])).toMatchObject({ chosen: null, number: 1 });
  });

  // Ruling 1282: "this Match" is the rows not voided. A reset voids Chloé's number 1: she starts
  // fresh and takes the leaving Fighter's number.
  it('after a reset, a Reserve takes the leaving Fighter’s number', () => {
    const voided = turns([1, 'slot-chloe']).map((row) => ({ ...row, id: 'old', voided: true }));
    const side = lyonOf([...voided, ...turns([1, 'slot-anna'], [2, 'slot-ben'])])!;
    const chloe = side.entries.find((entry) => entry.key === 'reserve-slot-chloe')!;

    expect(numberFor(side, chloe)).toBe(2);
  });
});

describe('what a pick writes, with no network', () => {
  it('a seat holder: his seat number, the next turn', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    await changeTo('seat-2');
    expect(await queue()).toEqual(['2 2 slot-ben']);
  });

  it('an empty seat: its number, with no row', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    await changeTo('seat-3');
    expect(await queue()).toEqual(['2 3 null']);
  });

  it('a Reserve never on yet in this Match: the leaving Fighter’s number', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna'], [2, 'slot-ben']));
    await changeTo('reserve-slot-chloe');
    expect(await queue()).toEqual(['3 2 slot-chloe']);
  });

  it('the proposed Reserve: the number she took', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna'], [2, 'slot-chloe'], [1, 'slot-anna']));
    await changeTo('reserve-slot-chloe');
    expect(await queue()).toEqual(['4 2 slot-chloe']);
  });

  // Ruling 1282: Chloé replaced Anna as number 1; Anna came back; Ben (2) is on and the proposal
  // is Fighter 3. The official picks Chloé: she goes on as number 1 again, never as Ben's 2.
  it('ruling 1282: a Reserve not proposed keeps the first number she took', async () => {
    await keepList(
      'm1',
      'lineups',
      turns([1, 'slot-anna'], [1, 'slot-chloe'], [1, 'slot-anna'], [2, 'slot-ben']),
    );
    const question = await changeTo('reserve-slot-chloe');
    expect(question.sides[0]?.chosen).toBe('seat-3');
    expect(await queue()).toEqual(['5 1 slot-chloe']);
  });

  it('ruling 1282: a Reserve proposed on her own number goes on with it', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna'], [1, 'slot-chloe'], [3, null]));
    const question = await changeTo('reserve-slot-chloe');
    expect(question.sides[0]?.chosen).toBe('reserve-slot-chloe');
    expect(await queue()).toEqual(['4 1 slot-chloe']);
  });

  it('who is on already: nothing', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    await changeTo('seat-1');
    expect(await queue()).toEqual([]);
  });

  it('ruling 1188: a bout in play with no line-up, the first change writes turn 1', async () => {
    const question = await changeTo('seat-2');
    expect(question.sides[0]?.chosen).toBeNull();
    expect(await queue()).toEqual(['1 2 slot-ben']);
  });

  it('ruling 1204: nothing pre-chosen; a Reserve writes turn 1 as number 1', async () => {
    await changeTo('reserve-slot-chloe');
    expect(await queue()).toEqual(['1 1 slot-chloe']);
    expect(fetch).not.toHaveBeenCalled();
  });
});

// Ruling 1187 with a Reserve (T6 fix 2). A correction rewrites the mistaken change, so the
// mistaken Fighter never came on: the Fighter who leaves is the one on BEFORE it.
describe('a correction of a mistaken pick', () => {
  const lineups = async () =>
    (await db.outbox.orderBy('id').toArray()).filter((row) => row.lineup !== undefined);

  it('Anna on, Ben by mistake, then Chloé: Chloé goes on as Anna’s 1, rewriting Ben', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    await changeTo('seat-2');
    const question = await changeTo('reserve-slot-chloe');

    expect(question.sides[0]).toMatchObject({ chosen: 'seat-2', number: 1 });
    expect(await queue()).toEqual(['2 2 slot-ben', '2 1 slot-chloe']);
    const [ben, chloe] = await lineups();
    expect(chloe?.lineup?.rewrites).toBe(ben?.clientUuid);
  });

  // T10 review Minor 1: driven at "Start round 2" and its 0-halt before any Resume, the path the
  // screen allows ("Change fighter" is live only at a halt of a bout in play).
  it('"Who starts round 2?" Ben over Anna, then Chloé at the 0-halt: number 1', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    const pressRound2 = () =>
      queueRoundPress({ matchId: 'm1', action: 'advance', round: 2, bout: BOUT });
    let opened: WhoStartsQuestion | null = null;
    await askThen(
      TEAM_BOUT,
      { kind: 'round', round: 2 },
      pressRound2,
      questionOnly((question) => {
        opened = question;
      }),
    );
    await answerThen(TEAM_BOUT, opened!, { red: 'seat-2', blue: 'seat-1' }, pressRound2, null);
    const question = await changeTo('reserve-slot-chloe');

    expect(question.sides[0]).toMatchObject({ chosen: 'seat-2', number: 1 });
    const rows = await db.outbox.orderBy('id').toArray();
    expect(rows.map((row) => row.kind)).toEqual(['lineup', 'lineup', 'round', 'lineup']);
    expect(await queue()).toContain('2 1 slot-chloe');
    const [ben, , chloe] = await lineups();
    expect(chloe?.lineup?.rewrites).toBe(ben?.clientUuid);
  });

  // T10 review Important 1: the question and the write read the tablet at two moments. A hit waits
  // in the queue (before Ben's tap); the correction opens as a rewrite and shows Chloé as 1; while
  // it is open the hit is sent and filed in `synced`. Confirm writes a new turn: Chloé leaves Ben's
  // 2 for herself, never Anna's 1 (ruling 1282 would keep a wrong number all Match).
  it('a hit sent while the correction is open: a new turn, Chloé takes Ben’s 2', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    const hitUuid = crypto.randomUUID();
    const hitId = await enqueue({
      clientUuid: hitUuid,
      matchId: 'm1',
      sequence: 1,
      type: 'clean',
      occurredAt: new Date(Date.now() - 60_000).toISOString(),
      firstStrikerColor: 'red',
      firstStrikeValue: 2,
      bout: BOUT,
    });
    await changeTo('seat-2');
    let opened: WhoStartsQuestion | null = null;
    await askThen(
      TEAM_BOUT,
      CHANGE_RED,
      () => undefined,
      questionOnly((question) => {
        opened = question;
      }),
    );
    expect(opened!.sides[0], 'the dialog read a rewrite').toMatchObject({ number: 1 });

    await markSynced(hitId, hitUuid, 'm1', 1, 'ex-1');
    await answerThen(TEAM_BOUT, opened!, { red: 'reserve-slot-chloe' }, () => undefined, null);

    const [ben, chloe] = (await lineups()).map((row) => row.lineup);
    expect(ben).toMatchObject({ turn: 2, position: 2, teamSlotId: 'slot-ben' });
    expect(chloe).toMatchObject({ turn: 3, position: 2, teamSlotId: 'slot-chloe', rewrites: null });
  });

  it('a hit since Ben came on: a new turn, Chloé takes Ben’s 2', async () => {
    await keepList('m1', 'lineups', turns([1, 'slot-anna']));
    await changeTo('seat-2');
    await enqueue({
      clientUuid: crypto.randomUUID(),
      matchId: 'm1',
      sequence: 1,
      type: 'clean',
      occurredAt: new Date().toISOString(),
      firstStrikerColor: 'red',
      firstStrikeValue: 2,
      bout: BOUT,
    });
    const question = await changeTo('reserve-slot-chloe');

    expect(question.sides[0]).toMatchObject({ chosen: 'seat-3', number: 2 });
    const [ben, chloe] = (await lineups()).map((row) => row.lineup);
    expect(ben).toMatchObject({ turn: 2, position: 2, teamSlotId: 'slot-ben' });
    expect(chloe).toMatchObject({ turn: 3, position: 2, teamSlotId: 'slot-chloe', rewrites: null });
  });
});

describe('the screens', () => {
  const read = (...path: string[]) => readFileSync(join(__dirname, '..', ...path), 'utf8');
  const view = read('components', 'MatchView.tsx');

  it('each named team gets the button, live at a halt; it opens the same picker', () => {
    expect(view).toContain(
      'const changeLive = changeFighterLive(boutStatus, boutClock?.status, !!match.lockedAt);',
    );
    expect(view).toContain(
      'onTap={() => void whoStarts.askChange(corner, { plan, round: series.round })}',
    );
    expect(view).toContain("changeFighter={changeFighterOf('red')}");
    expect(view).toContain("changeFighter={changeFighterOf('blue')}");
    expect(read('components', 'ScoringColumn.tsx')).toContain('{!readOnly && changeFighter}');
  });

  // T6 review Minor 3. The guard stays a `false` child, never a component that draws nothing:
  // the on-piste line hides for a team with no line-up only when it is handed no button.
  it('only a team with a named member gets the button', () => {
    expect(view).toMatch(
      /const changeFighterOf = \(corner: PickerCorner\) =>\s+namedCorners\(match\)\.includes\(corner\) && \(\s+<ChangeFighterButton/,
    );
  });

  it('ruling 1188: nothing asks it in the middle of a round; only its button does', () => {
    expect(view.match(/askChange/g)).toHaveLength(1);
  });

  it('says the team, in English and in French', () => {
    expect(en('pad.changeFighter.title', { team: 'Lyon' })).toBe('Change fighter · Lyon');
    expect(fr('pad.changeFighter.buttonFor', { team: 'Lyon' })).toBe(
      'Changer de combattant pour Lyon',
    );
  });
});
