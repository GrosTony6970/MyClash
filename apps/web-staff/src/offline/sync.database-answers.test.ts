/**
 * What the queue does with the API's answers about its database (ruling 1148).
 *
 * A number another entry of the bout holds is a 400 `sequence_taken`. The pad reads the sheet and
 * sends once more; refused twice, the entry is held in Review, and the post-event report says
 * `sequence`.
 */
import { SEQUENCE_TAKEN_CODE } from '@myclash/types/sequence-taken';
import { beforeEach, describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { getRejected } from './outbox';
import { summariseQuarantine } from './quarantine-report';
import { SyncEngine } from './sync';
import { API_URL, addCard, addHit, clearStore, mockServer } from './sync.press.fixtures';

/** The API's answer: its fixed sentence (`SEQUENCE_TAKEN_MESSAGE`) holds no word "sequence". */
const NUMBER_TAKEN = {
  status: 400,
  body: {
    code: SEQUENCE_TAKEN_CODE,
    message: "Another entry already holds this number on the bout's sheet.",
  },
};

beforeEach(clearStore);

describe('a number another entry of the bout holds', () => {
  it.each([
    ['a hit', addHit, 'exchanges m1'],
    ['a card', addCard, 'penalties m1'],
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
