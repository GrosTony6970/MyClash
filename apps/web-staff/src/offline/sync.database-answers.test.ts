/**
 * What the queue does with the API's answers about its database (ruling 1148).
 *
 * A number another entry of the bout holds is a 400 `sequence_taken`. The pad reads the sheet and
 * sends once more; refused twice, the entry is held in Review, and the post-event report says
 * `sequence`.
 *
 * A refusal is a 400 `database_refused`: a press is held at once. A fault is a 500, whose words are
 * always "Internal server error": the row stays in the queue, nothing is held, and no screen shows
 * those words.
 */
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { DATABASE_REFUSED_CODE } from '@myclash/types/database-refused';
import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { heldReason } from '../lib/refusal-copy';
import { syncBarLabel, syncPhaseOf } from '../lib/sync-bar';
import { db } from './db';
import { enqueue, getRejected } from './outbox';
import { summariseQuarantine } from './quarantine-report';
import { SyncEngine, type SyncState } from './sync';
import {
  API_URL,
  addCard,
  addHit,
  addLevel,
  addPress,
  addRound,
  clearStore,
  mockServer,
} from './sync.press.fixtures';

/** The API's answer: its fixed sentence (`SEQUENCE_TAKEN_MESSAGE`) holds no word "sequence". */
const NUMBER_TAKEN = {
  status: 400,
  body: {
    code: SEQUENCE_TAKEN_CODE,
    message: "Another entry already holds this number on the bout's sheet.",
  },
};

beforeEach(clearStore);

const addProtest = () =>
  enqueue({
    kind: 'protest',
    clientUuid: 'uuid-protest',
    matchId: 'm1',
    sequence: 1,
    side: { kind: 'registration', id: 'reg-1' },
    occurredAt: '2026-10-10T10:00:00.000Z',
  });

describe('a number another entry of the bout holds', () => {
  it.each([
    ['a hit', addHit, 'exchanges m1'],
    ['a card', addCard, 'penalties m1'],
    ['a protest', addProtest, 'protests m1'],
  ])(
    '%s held after its second try is reported as a sequence collision',
    async (_row, add, call) => {
      await add();
      const { calls } = mockServer(() => NUMBER_TAKEN);

      await new SyncEngine(API_URL).drain();

      expect(calls, 'sent once more under a number read from the server').toEqual([call, call]);
      const held = await getRejected();
      expect(held).toMatchObject([{ rejectedCode: SEQUENCE_TAKEN_CODE }]);
      expect(summariseQuarantine(held).reasonCodes).toEqual(['sequence']);
    },
  );
});

const EVERY_KIND = [
  ['a hit', () => addHit()],
  ['a card', () => addCard()],
  ['a protest', addProtest],
  ['a clock press', () => addPress('start')],
  ['a round press', () => addRound('advance', 2)],
  ['a step of a level bout', () => addLevel()],
] as const;

async function drainWatched(): Promise<SyncState | undefined> {
  const engine = new SyncEngine(API_URL);
  const states: SyncState[] = [];
  engine.subscribe((state) => states.push(state));
  await engine.drain();
  return states.at(-1);
}

describe('a fault of the server', () => {
  const SCRUBBED = 'Internal server error';
  const FAULT = {
    status: 500,
    body: { code: 'INTERNAL_SERVER_ERROR', message: SCRUBBED, detail: SCRUBBED },
  };

  it.each(EVERY_KIND)('%s stays in the queue: nothing is held', async (_row, add) => {
    await add();
    const { calls } = mockServer(() => FAULT);

    const last = await drainWatched();

    expect(calls, 'asked once: no second try').toHaveLength(1);
    expect(await db.outbox.count()).toBe(1);
    expect(await db.rejected.count()).toBe(0);
    expect(last).toMatchObject({ status: 'error', pendingCount: 1, rejectedCount: 0 });
  });

  it.each([
    ['en', messages.en, '⚠ SYNC ERROR'],
    ['fr', messages.fr, '⚠ ERREUR DE SYNCHRO'],
  ] as const)('the sync bar says it in %s', async (_locale, tree, words) => {
    await addHit();
    mockServer(() => FAULT);

    const last = await drainWatched();

    const phase = syncPhaseOf('online', last?.status);
    expect(syncBarLabel(phase, 0, createTranslator(tree), 1, 0, 0)).toBe(words);
  });
});

describe('a refusal of the database', () => {
  const REFUSED = {
    status: 400,
    body: { code: DATABASE_REFUSED_CODE, message: 'The database refused this request.' },
  };

  it.each(EVERY_KIND)('%s is held, and said in French', async (_row, add) => {
    await add();
    mockServer(() => REFUSED);

    await drainWatched();

    const held = await getRejected();
    expect(held).toMatchObject([{ rejectedCode: DATABASE_REFUSED_CODE }]);
    const t = createTranslator(messages.fr);
    expect(heldReason(held[0]!, t)).toBe(t('pad.quarantine.databaseRefused'));
    expect(summariseQuarantine(held).reasonCodes).toEqual(['other']);
  });
});
