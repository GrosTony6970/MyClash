import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ApiResult } from '@myclash/api-client';
import type { LineupRow } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '../offline/db';
import { keepList, keptList } from '../offline/kept-bout';
import { voidKeptLineups } from '../offline/kept-lineups';
import { postCorrection } from './correction-post';

/**
 * Ruling 1203. The official resets the bout, online; the list read that follows fails. The kept
 * copy must already say "voided", or "Who starts?" is not asked for the bout fought again and its
 * hits are stamped with the cancelled line-up.
 */
const ANNA: LineupRow = {
  id: 'lu-1',
  teamId: 'team-lyon',
  turn: 1,
  position: 1,
  teamSlotId: 'slot-anna',
  name: 'Anna',
  removed: false,
  occurredAt: '2026-12-02T10:00:00.000Z',
  recordedAt: '2026-12-02T10:00:00.000Z',
  voided: false,
};

const answered = (result: ApiResult<unknown>) => () => Promise.resolve(result);
const voidedOf = async () =>
  ((await keptList<LineupRow>('bout-1', 'lineups')) ?? []).map((row) => row.voided);

beforeEach(async () => {
  await db.reads.clear();
  await keepList('bout-1', 'lineups', [ANNA, { ...ANNA, id: 'lu-2', teamId: 'team-paris' }]);
});
// A spy of a test that failed first must not live on into the next ones.
afterEach(() => vi.restoreAllMocks());

describe('the drawer’s Reset and the kept line-ups', () => {
  it('voids every kept row of the bout before the screen reads again', async () => {
    let seenByOnDone: Promise<boolean[]> | undefined;

    const result = await postCorrection(
      answered({ ok: true, data: {} }),
      () => voidKeptLineups('bout-1'),
      () => {
        seenByOnDone = voidedOf();
      },
    );

    expect(result.ok).toBe(true);
    expect(await seenByOnDone).toEqual([true, true]);
  });

  it('leaves them when the server refuses the Reset, and does not refresh the screen', async () => {
    let done = 0;
    const refused: ApiResult<unknown> = {
      ok: false,
      kind: 'http',
      status: 409,
      detail: 'The bout is locked',
      code: 'match_locked',
      details: null,
      validationErrors: null,
    };

    const result = await postCorrection(
      answered(refused),
      () => voidKeptLineups('bout-1'),
      () => (done += 1),
    );

    expect(result).toBe(refused);
    expect(done).toBe(0);
    expect(await voidedOf()).toEqual([false, false]);
  });

  it('keeps them voided when a read asked before the Reset lands after it', async () => {
    await postCorrection(
      answered({ ok: true, data: {} }),
      () => voidKeptLineups('bout-1'),
      () => undefined,
    );
    await keepList('bout-1', 'lineups', [ANNA]);

    expect(await voidedOf()).toEqual([true, true]);
  });

  // The T2 fix round: a void that fails leaves a trace, and the screen is still read again.
  it('writes a void the store refused to the console, and still refreshes the screen', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    let done = 0;

    const result = await postCorrection(
      answered({ ok: true, data: {} }),
      () => Promise.reject(new Error('QuotaExceededError')),
      () => (done += 1),
    );

    expect(result.ok).toBe(true);
    expect(done).toBe(1);
    expect(error).toHaveBeenCalledWith(
      '[pad] a step after a correction the server took could not be written',
      expect.objectContaining({ message: 'QuotaExceededError' }),
    );
  });

  it('runs the other corrections as before: the screen is refreshed after a 2xx', async () => {
    let done = 0;
    await postCorrection(answered({ ok: true, data: {} }), undefined, () => (done += 1));
    expect(done).toBe(1);
  });

  it('is wired to the drawer’s Reset, with its bout', () => {
    const drawer = readFileSync(
      join(__dirname, '..', 'components', 'MatchCorrectionsDrawer.tsx'),
      'utf8',
    );
    expect(drawer).toContain('const result = await postCorrection(send, afterOk, onDone);');
    expect(drawer).toMatch(
      /post\(\s*`\/api\/v1\/matches\/\$\{matchId\}\/reset`,\s*\{[^}]*\},\s*\(\) => voidKeptLineups\(matchId\),\s*\)/,
    );
  });
});
