/**
 * A change of fighter that does not go never stops the hits (slice 2b, call 2, refresh 2): a gone
 * bout holds it, a fault of its door leaves it queued and uncounted, and a dead network counts as
 * for every row. A later change of its own turn waits behind it (call 5).
 */
import 'fake-indexeddb/auto';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { beforeEach, describe, expect, it } from 'vitest';
import { heldReason } from '../lib/refusal-copy';
import { db } from './db';
import { getRejected } from './outbox';
import { SyncEngine, type SyncState } from './sync';
import { ANNA, BEN, CHLOE, LYON, PARIS, addLineup, clearAll } from './sync.lineup.fixtures';
import {
  API_URL,
  OFFLINE,
  addHit,
  addPress,
  mockServer,
  queued,
  refused,
  type Answer,
} from './sync.press.fixtures';

beforeEach(clearAll);

const GONE = refused(404, 'match_not_found');
const FAULT: Answer = { status: 500, body: { message: 'Internal server error' } };
const en = createTranslator(messages.en);

/** Three changes of fighter of three turns that do not wait for one another. */
async function threeChanges() {
  await addLineup({}, 'm1');
  await addLineup({ teamId: PARIS, teamName: 'Paris' }, 'm1');
  await addLineup({}, 'm2');
}

async function drainWatched(): Promise<SyncState[]> {
  const engine = new SyncEngine(API_URL);
  const states: SyncState[] = [];
  engine.subscribe((state) => states.push(state));
  await engine.drain();
  return states;
}

describe('a gone bout never stops the queue', () => {
  it('its changes are held with match_not_found, its Start waits, the hit of B goes in the same pass', async () => {
    await addLineup({}, 'm1');
    await addLineup({ teamId: PARIS, teamName: 'Paris' }, 'm1');
    await addPress('start', 'm1');
    await addHit('m2');
    const { calls } = mockServer((call) => (call.includes(' m1') ? GONE : undefined));

    await new SyncEngine(API_URL).drain();

    expect(calls.at(-1)).toBe('exchanges m2');
    const held = await getRejected();
    expect(held.map((row) => [row.kind, row.rejectedCode])).toEqual([
      ['lineup', 'match_not_found'],
      ['lineup', 'match_not_found'],
    ]);
    expect(heldReason(held[0]!, en)).toBe(en('pad.quarantine.boutGone'));
    expect(await queued(), 'a 404 is no verdict on a press').toEqual(['press start']);
  });

  it('a 404 with no code is no verdict: the change stays queued, sent again with its id', async () => {
    const row = await addLineup();
    const { bodies } = mockServer(() => ({ status: 404, body: { message: 'Not Found' } }));
    const engine = new SyncEngine(API_URL);

    await engine.drain();
    await engine.drain();

    expect(await getRejected()).toEqual([]);
    expect((await db.outbox.get(row.id!))?.attempts).toBe(2);
    expect(bodies.map((body) => body['clientUuid'])).toEqual([row.clientUuid, row.clientUuid]);
  });

  it('a 500 is no verdict either: the same id next time', async () => {
    const row = await addLineup();
    const { bodies } = mockServer(() => FAULT);
    const engine = new SyncEngine(API_URL);

    await engine.drain();
    await engine.drain();

    expect(await getRejected()).toEqual([]);
    expect(bodies.map((body) => body['clientUuid'])).toEqual([row.clientUuid, row.clientUuid]);
  });

  it('a 404 match_not_found on a HIT is still no verdict: it stays queued', async () => {
    await addHit('m1');
    mockServer(() => GONE);

    await new SyncEngine(API_URL).drain();

    expect(await getRejected()).toEqual([]);
    expect(await queued()).toEqual(['hit']);
  });
});

describe('a fault of the line-up door never stops the queue', () => {
  it('three changes answered 500 stay queued with their ids; the hit behind goes; the bar is red', async () => {
    await threeChanges();
    await addHit('m3');
    const before = (await db.outbox.toArray()).map((row) => row.clientUuid);
    const { calls } = mockServer((call) => (call.startsWith('lineups') ? FAULT : undefined));

    const states = await drainWatched();

    expect(calls.at(-1)).toBe('exchanges m3');
    expect((await db.outbox.toArray()).map((row) => row.clientUuid)).toEqual(before.slice(0, 3));
    expect(states.at(-1)?.status).toBe('error');
  });

  it('nor resets the count: hits of A and B, a change, a hit of C fail; the hit of D is never sent', async () => {
    await addHit('m1');
    await addHit('m2');
    await addLineup({}, 'm5');
    await addHit('m3');
    await addHit('m4');
    const { calls } = mockServer(() => FAULT);

    const states = await drainWatched();

    expect(calls).toEqual([
      'exchanges m1',
      'exchanges m2',
      `lineups m5 ${LYON} 1 1`,
      'exchanges m3',
    ]);
    expect(states.at(-1)?.status).toBe('error');
  });

  it('a dead network is everybody’s: three changes that meet none end the send', async () => {
    await threeChanges();
    await addHit('m3');
    const { calls } = mockServer((call) => (call.startsWith('lineups') ? OFFLINE : undefined));

    const states = await drainWatched();

    expect(calls).not.toContain('exchanges m3');
    expect(states.at(-1)?.status).toBe('offline');
  });
});

describe('a change waits behind an earlier change of its own turn (call 5)', () => {
  it('Ben meets a fault: Chloé, who corrects him, waits until he is answered, and she is kept', async () => {
    const anna = await addLineup({ ...ANNA });
    const stored = new Map<string, unknown>();
    let benFails = true;
    const server = mockServer((_, nth) => {
      const body = server.bodies[nth - 1]!;
      if (body['teamSlotId'] === BEN.teamSlotId && benFails) return FAULT;
      stored.set(`${String(body['teamId'])}/${String(body['turn'])}`, body['teamSlotId']);
      return undefined;
    });
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    const ben = await addLineup({ ...BEN, rewrites: anna.clientUuid });
    await addLineup({ ...CHLOE, rewrites: ben.clientUuid });

    await engine.drain();
    expect(server.calls.slice(1), 'Chloé is not sent while Ben waits').toEqual([
      `lineups m1 ${LYON} 1 1`,
    ]);
    expect(server.bodies.at(-1)?.['teamSlotId']).toBe(BEN.teamSlotId);

    benFails = false;
    await engine.drain();
    expect(stored.get(`${LYON}/1`)).toBe(CHLOE.teamSlotId);
    expect(await queued()).toEqual([]);
  });

  it('Anna stored but answered 503: Ben is not sent in that pass; the next replays Anna, then Ben', async () => {
    const anna = await addLineup({ ...ANNA });
    await addLineup({ ...BEN, rewrites: anna.clientUuid });
    let first = true;
    const server = mockServer(() => {
      if (!first) return undefined;
      first = false;
      return OFFLINE;
    });
    const engine = new SyncEngine(API_URL);

    await engine.drain();
    expect(server.bodies.map((body) => body['teamSlotId'])).toEqual([ANNA.teamSlotId]);

    await engine.drain();
    expect(server.bodies.map((body) => body['teamSlotId'])).toEqual([
      ANNA.teamSlotId,
      ANNA.teamSlotId,
      BEN.teamSlotId,
    ]);
    expect(await queued()).toEqual([]);
  });

  it('a change that waits is no failure: two such pairs, then a hit of another bout, which goes', async () => {
    const anna = await addLineup({ ...ANNA });
    await addLineup({ ...BEN, rewrites: anna.clientUuid });
    const paris = await addLineup({ teamId: PARIS, teamName: 'Paris' });
    await addLineup({ teamId: PARIS, teamName: 'Paris', ...BEN, rewrites: paris.clientUuid });
    await addHit('m2');
    const { calls } = mockServer((call) => (call.startsWith('lineups') ? OFFLINE : undefined));

    await new SyncEngine(API_URL).drain();

    expect(calls).toEqual([`lineups m1 ${LYON} 1 1`, `lineups m1 ${PARIS} 1 1`, 'exchanges m2']);
  });
});
