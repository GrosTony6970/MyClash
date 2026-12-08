/**
 * The body of a queued "Duel lost" (slice 6 B4; call 11): the "End round" body with `lost`, whole.
 * The API's `roundEndSchema` takes exactly these five keys
 * (`apps/api/src/modules/matches/dto/matches.dto.round-press-payload.test.ts`, "takes `lost`, now
 * and sent late"). An advance never carries it (its door is strict), and an "End round" with no
 * loss, a best-of's or a relay's, is the body of before: no `lost` key.
 */
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './db';
import { queueRoundPress } from './press-queue';
import { roundPressBody } from './press-send';

const BOUT = { label: 'P1', red: 'Lyon', blue: 'Paris' };
const AT_TEN = { wall: Date.parse('2026-12-08T10:00:00.000Z'), page: 60_000, origin: 1 };
const TWENTY_LATER = {
  ...AT_TEN,
  wall: AT_TEN.wall + 20 * 60_000,
  page: AT_TEN.page + 20 * 60_000,
};

beforeEach(async () => {
  await db.outbox.clear();
});

describe('the body of a queued "Duel lost"', () => {
  it('is the "End round" body with `lost`, whole', async () => {
    const row = await queueRoundPress(
      {
        matchId: 'm1',
        action: 'end',
        round: 2,
        bout: BOUT,
        endScore: { red: 3, blue: 3 },
        lost: 'red',
      },
      AT_TEN,
    );

    expect(await db.outbox.get(row.id!)).toMatchObject({
      roundAction: 'end',
      round: 2,
      lost: 'red',
    });
    expect(roundPressBody(row, TWENTY_LATER)).toEqual({
      clientUuid: row.clientUuid,
      round: 2,
      pressedAt: '2026-12-08T10:00:00.000Z',
      sentAt: '2026-12-08T10:20:00.000Z',
      lost: 'red',
    });
  });

  it('names both teams when nobody came', async () => {
    const row = await queueRoundPress(
      {
        matchId: 'm1',
        action: 'end',
        round: 3,
        bout: BOUT,
        endScore: { red: 0, blue: 0 },
        lost: 'both',
      },
      AT_TEN,
    );

    expect(roundPressBody(row, TWENTY_LATER)).toMatchObject({ round: 3, lost: 'both' });
  });
});

describe('the bodies with no loss are those of before', () => {
  it('an advance carries no `lost`, even on a row that names one', async () => {
    const row = await queueRoundPress(
      { matchId: 'm1', action: 'advance', round: 3, bout: BOUT },
      AT_TEN,
    );

    expect(roundPressBody({ ...row, lost: 'blue' }, TWENTY_LATER)).toEqual({
      clientUuid: row.clientUuid,
      round: 3,
      pressedAt: '2026-12-08T10:00:00.000Z',
      sentAt: '2026-12-08T10:20:00.000Z',
    });
  });

  it('a best-of\'s or a relay\'s "End round": the four keys, no `lost`', async () => {
    const row = await queueRoundPress(
      { matchId: 'm1', action: 'end', round: 1, bout: BOUT, endScore: { red: 3, blue: 2 } },
      AT_TEN,
    );

    expect(row).not.toHaveProperty('lost');
    expect(roundPressBody(row, TWENTY_LATER)).toEqual({
      clientUuid: row.clientUuid,
      round: 1,
      pressedAt: '2026-12-08T10:00:00.000Z',
      sentAt: '2026-12-08T10:20:00.000Z',
    });
  });
});
