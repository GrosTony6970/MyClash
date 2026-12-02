/**
 * The bodies the pad posts for a stamped hit, card and protest (slice 2b, call 6). The stamp keys
 * are sent only when a stamp exists (pass-1 MINOR 6): the doors are strict, a key an API of before
 * 2a does not know is a 400, and a held hit holds its bout. So a body with no stamp is the body of
 * before, key for key: an individual bout's above all (hard rule 3).
 */
import 'fake-indexeddb/auto';
import type { LineupRow } from '@myclash/types/lineups';
import { beforeEach, describe, expect, it } from 'vitest';
import { queueCard } from './card-queue';
import type { QueuedSide } from './queued-side';
import { keepList } from './kept-bout';
import { enqueue, getRejected } from './outbox';
import { queueProtest } from './protest-queue';
import { SyncEngine } from './sync';
import { LYON, PARIS, clearAll } from './sync.lineup.fixtures';
import { API_URL, AT_TEN, BOUT, mockServer, refused } from './sync.press.fixtures';

beforeEach(clearAll);

const ANNA = { teamSlotId: 'slot-anna', position: 1 };
const MARC = { teamSlotId: null, position: 2 };

const listed = (id: string, teamId: string, on: typeof ANNA | typeof MARC): LineupRow => ({
  id,
  teamId,
  turn: 1,
  ...on,
  name: on.teamSlotId ? 'Anna' : null,
  removed: false,
  occurredAt: '2026-10-10T10:00:00.000Z',
  recordedAt: '2026-10-10T10:00:00.000Z',
  voided: false,
});

/** Lyon has Anna on as number 1; Paris has its number 2 on, a seat with no name. */
const bothOn = () =>
  keepList('m1', 'lineups', [listed('lu-1', LYON, ANNA), listed('lu-2', PARIS, MARC)]);

function addHit(sides?: { red: string | null; blue: string | null }) {
  return enqueue({
    clientUuid: crypto.randomUUID(),
    matchId: 'm1',
    sequence: 1,
    type: 'clean',
    occurredAt: new Date(AT_TEN.wall).toISOString(),
    firstStrikerColor: 'red',
    firstStrikeValue: 2,
    bout: BOUT,
    ...(sides ? { sides } : {}),
  });
}

const addCard = (side: QueuedSide) =>
  queueCard({
    matchId: 'm1',
    sequence: 2,
    side,
    bout: BOUT,
    directCard: 'yellow',
    reason: 'Excessive force',
    cardedColor: 'blue',
  });

const addProtest = (side: QueuedSide) =>
  queueProtest({
    matchId: 'm1',
    sequence: 3,
    side,
    clockTimeMs: null,
    round: 1,
    bout: BOUT,
    cardedColor: 'red',
  });

/** Every row of the queue sent; the body of each door, in the order sent. */
async function sentBodies() {
  const { calls, bodies } = mockServer();
  await new SyncEngine(API_URL).drain();
  const of = (door: string) => bodies.filter((_, i) => calls[i] === `${door} m1`);
  return { hits: of('exchanges'), cards: of('penalties'), protests: of('protests') };
}

const HIT_KEYS = [
  'clientUuid',
  'sequence',
  'type',
  'occurredAt',
  'sentAt',
  'firstStrikerColor',
  'firstStrikeValue',
  'afterblowValue',
  'noExchangeReason',
  'clockTimeMs',
];
const CARD_KEYS = ['clientUuid', 'sequence', 'registrationId', 'occurredAt', 'sentAt'];

describe('a stamped entry', () => {
  it('a hit posts redStamp and blueStamp, the stamp alone', async () => {
    await bothOn();
    await addHit({ red: LYON, blue: PARIS });

    const { hits } = await sentBodies();

    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ redStamp: ANNA, blueStamp: MARC });
    expect(Object.keys(hits[0]!)).toEqual([...HIT_KEYS, 'redStamp', 'blueStamp']);
  });

  it('a card and a protest post the stamp of their own side', async () => {
    await bothOn();
    await addCard({ kind: 'team', id: PARIS });
    await addProtest({ kind: 'team', id: LYON });

    const { cards, protests } = await sentBodies();

    const teamKeys = ['clientUuid', 'sequence', 'teamId', 'occurredAt', 'sentAt', 'clockTimeMs'];
    expect(Object.keys(cards[0]!).sort()).toEqual(
      [...teamKeys, 'directCard', 'reason', 'stamp'].sort(),
    );
    expect(Object.keys(protests[0]!).sort()).toEqual([...teamKeys, 'stamp'].sort());
    expect([cards[0]!.teamId, cards[0]!.stamp]).toEqual([PARIS, MARC]);
    expect([protests[0]!.teamId, protests[0]!.stamp]).toEqual([LYON, ANNA]);
  });

  // T4 review Minor T1: no edit can fix a stamp (ruling 1178), so a Retry must post the same one.
  it('a held hit keeps its stamp after a Retry: the resend posts the same stamps', async () => {
    await bothOn();
    await addHit({ red: LYON, blue: PARIS });
    // The first send and its fresh-sequence try are refused: the hit is held.
    const { calls, bodies } = mockServer((_, nth) =>
      nth <= 2 ? refused(400, 'bout_not_started') : undefined,
    );
    const engine = new SyncEngine(API_URL);
    await engine.drain();
    expect(await getRejected()).toHaveLength(1);

    expect(await engine.retryRejected()).toBe(1);

    expect(calls).toEqual(['exchanges m1', 'exchanges m1', 'exchanges m1']);
    expect([bodies[2]!.redStamp, bodies[2]!.blueStamp]).toEqual([ANNA, MARC]);
    expect(await getRejected()).toEqual([]);
  });
});

describe('an entry with no stamp posts no stamp key at all', () => {
  it('an individual bout: the bodies of before, key for key', async () => {
    await addHit();
    await addCard({ kind: 'registration', id: 'reg-1' });
    await addProtest({ kind: 'registration', id: 'reg-2' });

    const { hits, cards, protests } = await sentBodies();

    expect(Object.keys(hits[0]!)).toEqual(HIT_KEYS);
    expect(Object.keys(cards[0]!)).toEqual([...CARD_KEYS, 'clockTimeMs', 'directCard', 'reason']);
    expect(Object.keys(protests[0]!)).toEqual([...CARD_KEYS, 'clockTimeMs']);
  });

  it('a team bout with no line-up yet: no key either', async () => {
    await addHit({ red: LYON, blue: PARIS });
    await addCard({ kind: 'team', id: PARIS });
    await addProtest({ kind: 'team', id: LYON });

    const { hits, cards, protests } = await sentBodies();

    expect(Object.keys(hits[0]!)).toEqual(HIT_KEYS);
    expect(cards[0]).not.toHaveProperty('stamp');
    expect(protests[0]).not.toHaveProperty('stamp');
  });

  it('a hit with one corner on: the other corner’s key is not sent', async () => {
    await keepList('m1', 'lineups', [listed('lu-1', LYON, ANNA)]);
    await addHit({ red: LYON, blue: PARIS });

    const { hits } = await sentBodies();

    expect(Object.keys(hits[0]!)).toEqual([...HIT_KEYS, 'redStamp']);
  });
});
