/**
 * The store keeps no hit's body for ever (review FX1 M1, ruling 1294). `markSynced` keeps what the
 * swap counter of Exchanges reads of a hit the server took; once a read of the list of hits that
 * left after it has landed, no read counts it again, and its body goes (`spentOf`, `dropSent`).
 */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './db';
import { markSynced } from './outbox';
import { sentRowsOf, spentOf, type SentRow } from './sent-rows';
import { dropSent } from './sent-store';
import { addHit, clearStore } from './sync.press.fixtures';

beforeEach(clearStore);
afterEach(() => vi.restoreAllMocks());

const keptOf = async () => sentRowsOf(await db.synced.toArray(), performance.timeOrigin);
const uuidsOf = (rows: readonly SentRow[]) => rows.map(({ clientUuid }) => clientUuid);

async function keptHit() {
  const id = await addHit('m1', 'hit-1');
  await markSynced(id, 'hit-1', 'm1', 1, 'srv-1', undefined, { round_number: 1 });
  return keptOf();
}

describe('the store keeps no hit’s body for ever', () => {
  it('a read of the list that left after it has landed: its body goes, the row stays', async () => {
    const sent = await keptHit();

    await dropSent(spentOf(sent, performance.now()));

    const row = await db.synced.get('hit-1');
    expect(row).toMatchObject({ clientUuid: 'hit-1', serverId: 'srv-1', sequence: 1 });
    expect(row?.sent).toBeUndefined();
    expect(row?.sentAt).toBeUndefined();
  });

  it('a read that left before it, or the tablet’s copy of the list: its body stays', async () => {
    const sent = await keptHit();

    await dropSent(spentOf(sent, sent[0]!.at));
    await dropSent(spentOf(sent, null));

    expect(uuidsOf(await keptOf())).toEqual(['hit-1']);
  });

  it('a resend of it filed since keeps its own body', async () => {
    const sent = await keptHit();
    const again = await addHit('m1', 'hit-1');
    await markSynced(again, 'hit-1', 'm1', 1, 'srv-1', undefined, { round_number: 1 });

    await dropSent(spentOf(sent, performance.now()));

    expect(uuidsOf(await keptOf())).toEqual(['hit-1']);
  });

  it('the bout screen drops them as its list of hits lands', () => {
    const hook = readFileSync(join(__dirname, '..', 'hooks', 'useMatchScoringData.ts'), 'utf8');

    expect(hook).toMatch(
      /useEffect\(\(\) => \{\s+void dropSent\(spentOf\(sent, askedAt\)\);\s+\}, \[sent, askedAt\]\);/,
    );
  });

  it('a store that refuses the drop says so on the console, and throws nothing at the screen', async () => {
    const sent = await keptHit();
    const refusal = new Error('quota');
    vi.spyOn(db.synced, 'update').mockRejectedValueOnce(refusal);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await expect(dropSent(spentOf(sent, performance.now()))).resolves.toBeUndefined();

    expect(warn).toHaveBeenCalledWith(
      '[pad] the sent hits could not be dropped from the tablet',
      expect.objectContaining({ message: 'quota' }),
    );
  });
});
