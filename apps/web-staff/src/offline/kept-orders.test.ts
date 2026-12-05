import 'fake-indexeddb/auto';
import type { DeclaredOrders } from '@myclash/types/lineups';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchInfo } from '../components/MatchView';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { keepPisteOf } from '../lib/keep-piste';
import { PISTE, json } from '../lib/piste-read.fixtures';
import { db } from './db';
import { forgetBout, keepBout, keepBoutsAskedAt, keptBout } from './kept-bout';
import { keepOrdersIn, keptOrdersKey, keptPairOf } from './kept-orders';

/**
 * The bout's declared pair the tablet keeps (slice 5, Calls 23 and 25): by the time of the read
 * that brought it, in a row of its own, never in the bout's copy. Lyon is red, Paris blue.
 */

const LYON = 'team-lyon';
const PARIS = 'team-paris';
const TEAMS = [LYON, PARIS];

/** A pair as the server answers it: its teams listed by team id, never by colour. */
const pair = (clientUuid = 'pair-1'): DeclaredOrders => ({
  clientUuid,
  recordedAt: '2026-12-01T10:00:00.000Z',
  teams: [
    {
      teamId: LYON,
      places: [
        { position: 2, teamSlotId: 'slot-ben', name: 'Ben', removed: false },
        { position: 1, teamSlotId: 'slot-anna', name: 'Anna', removed: false },
        { position: 3, teamSlotId: 'slot-chloe', name: 'Chloé', removed: false },
      ],
    },
    {
      teamId: PARIS,
      places: [
        { position: 1, teamSlotId: 'slot-marc', name: 'Marc', removed: false },
        { position: 3, teamSlotId: null, name: null, removed: false },
        { position: 2, teamSlotId: null, name: null, removed: false },
      ],
    },
  ],
});

/** The rules of each Tournament of the piste: with them, a bout not started is kept. */
const CONFIG = { scoringConfig: { afterblowMode: 'full' }, matchFormat: { pointCap: 7 } };

const T1 = 1_000;
const T2 = 2_000;
const T3 = 3_000;

/** The bout as one read of the server gives it, with the summary's pair. */
const read = (orders: MatchInfo['orders']): MatchInfo => ({ ...TEAM_BOUT, orders });
/** The bout screen's read of the bout, asked at `askedAt`, kept. */
const keep = (orders: MatchInfo['orders'], askedAt: number) =>
  keepBoutsAskedAt([read(orders)], askedAt, new Map());

beforeEach(async () => {
  await db.reads.clear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the pair is kept by the time of the read that brought it (Call 23)', () => {
  it('is the pair a read brought, with the time of its ask', async () => {
    await keep(pair(), T1);

    expect(await keptPairOf('m1', TEAMS)).toEqual(pair());
    expect(await db.reads.get(keptOrdersKey('m1'))).toEqual({
      path: 'orders/m1',
      body: pair(),
      fetchedAt: T1,
    });
  });

  it('is erased by an explicit null from a read asked later', async () => {
    await keep(pair(), T1);

    await keep(null, T2);

    expect(await keptPairOf('m1', TEAMS)).toBeNull();
    expect((await db.reads.get(keptOrdersKey('m1')))?.body).toBeNull();
  });

  it.each([
    ['a pair', pair('pair-old')],
    ['null', null],
  ])('a read asked earlier that lands later writes nothing: %s', async (_, earlier) => {
    await keep(pair(), T2);

    await keep(earlier, T1);

    expect(await keptPairOf('m1', TEAMS)).toEqual(pair());
  });

  it('a read asked earlier writes nothing over a null asked later', async () => {
    await keep(null, T2);

    await keep(pair(), T1);

    expect(await keptPairOf('m1', TEAMS)).toBeNull();
  });

  it('a pair asked at the same time as the kept one is written', async () => {
    await keep(pair('pair-a'), T1);

    await keep(pair('pair-b'), T1);

    expect((await keptPairOf('m1', TEAMS))?.clientUuid).toBe('pair-b');
  });

  it.each([
    ['not read', 'unknown' as const],
    ['of a server before slice 5', undefined],
  ])('a read whose pair is %s never writes, nor erases', async (_, answer) => {
    await keep(answer, T1);
    expect(await db.reads.get(keptOrdersKey('m1'))).toBeUndefined();

    await keep(pair(), T1);
    await keep(answer, T2);
    expect(await db.reads.get(keptOrdersKey('m1'))).toEqual({
      path: 'orders/m1',
      body: pair(),
      fetchedAt: T1,
    });
  });

  // The pad sent its pair; the answer arrived at T3 (T8 keeps it with that time). A summary asked
  // at T2, during the send, lands after it with no pair: it must not erase the sent pair.
  it('a send’s answer kept at its arrival is not erased by a summary asked before it', async () => {
    await keepOrdersIn('m1', pair('sent'), T3);

    await keep(null, T2);

    expect((await keptPairOf('m1', TEAMS))?.clientUuid).toBe('sent');
  });

  it('is kept per bout', async () => {
    await keepOrdersIn('m1', pair('one'), T1);
    await keepOrdersIn('m2', pair('two'), T1);

    expect((await keptPairOf('m1', TEAMS))?.clientUuid).toBe('one');
    expect((await keptPairOf('m2', TEAMS))?.clientUuid).toBe('two');
  });
});

describe('the pair is used only for the bout’s two teams now', () => {
  // A re-fill cleared a side (the server voided the pair) and filled the same team back: the
  // next read, asked after the void, says no pair. The two teams are sides again; nothing is used.
  it('the re-fill story: a later null leaves no pair, though the same two teams are sides', async () => {
    await keep(pair(), T1);

    await keep(null, T2);

    expect(await keptPairOf('m1', TEAMS)).toBeNull();
  });

  // The pair lists Lyon first (its id sorts first); on this bout Paris is red. The same two teams.
  it('compares the two teams as a set, whatever the colours', async () => {
    await keepOrdersIn('m1', pair(), T1);

    expect(await keptPairOf('m1', [PARIS, LYON])).toEqual(pair());
    expect(await keptPairOf('m1', [LYON, PARIS])).toEqual(pair());
  });

  it.each([
    ['another team in a side', [LYON, 'team-nantes']],
    ['one team twice', [LYON, LYON]],
    ['one side only', [LYON]],
    ['no team', []],
  ])('is null with %s', async (_, teamIds) => {
    await keepOrdersIn('m1', pair(), T1);

    expect(await keptPairOf('m1', teamIds)).toBeNull();
  });

  it('is null when no pair was ever kept', async () => {
    expect(await keptPairOf('m1', TEAMS)).toBeNull();
  });
});

describe('one copy of the pair on the tablet (Call 25)', () => {
  it('the bout’s copy holds no `orders` key, from the screen’s read and from the piste’s', async () => {
    await keepBout(read(pair()), T1, undefined);
    expect(await keptBout('m1')).toMatchObject({ readAt: T1 });
    expect(Object.keys((await keptBout('m1'))!.match)).not.toContain('orders');

    await keepBoutsAskedAt([read(pair()), { ...read(null), id: 'm2' }], T2, new Map());
    expect(Object.keys((await keptBout('m1'))!.match)).not.toContain('orders');
    expect(Object.keys((await keptBout('m2'))!.match)).not.toContain('orders');
    expect(await keptPairOf('m1', TEAMS)).toEqual(pair());
  });

  // The bout's copy is not written (a later ask holds it); its pair keeps its own rule.
  it('the pair keeps its own time, apart from the bout’s copy', async () => {
    await keepBout({ ...read(undefined), redScore: 4 }, T3, undefined);

    await keepBout(read(pair()), T2, undefined);

    expect((await keptBout('m1'))?.match.redScore).toBe(4);
    expect(await keptPairOf('m1', TEAMS)).toEqual(pair());
  });

  // The piste was asked at T1; its answer lands at T3. Bout 2 is not started, so its copy is kept.
  it('the piste read keeps it too, with the time the piste was asked', async () => {
    const withPair = {
      ...PISTE,
      bouts: PISTE.bouts.map((bout) =>
        bout.match.id === 'bout-2'
          ? { ...bout, summary: { ...bout.summary!, orders: pair(), blindLineUp: true } }
          : bout,
      ),
    };
    let land: ((response: Response) => void) | null = null;
    const answer = (url: string) => {
      if (url.endsWith('/bouts')) return new Promise<Response>((resolve) => (land = resolve));
      if (url.endsWith('/match-config')) return Promise.resolve(json(CONFIG));
      return Promise.resolve(json({ id: 'cards-a', name: 'House' }));
    };
    const fetchFn = ((url: string) => answer(url)) as typeof fetch;
    vi.stubGlobal('fetch', fetchFn);
    vi.useFakeTimers({ toFake: ['Date'], now: T1 });

    const keeping = keepPisteOf('', 'lice-1', fetchFn);
    await vi.waitFor(() => expect(land).not.toBeNull());
    vi.setSystemTime(T3);
    land!(json(withPair));
    expect(await keeping).toBe('piste');

    expect(await db.reads.get(keptOrdersKey('bout-2'))).toEqual({
      path: 'orders/bout-2',
      body: pair(),
      fetchedAt: T1,
    });
    const copy = (await keptBout('bout-2'))!.match;
    expect(copy.blindLineUp).toBe(true);
    expect(Object.keys(copy)).not.toContain('orders');
  });

  it('is forgotten with the bout, and another bout’s is not', async () => {
    await keepOrdersIn('m1', pair(), T1);
    await keepOrdersIn('m2', pair(), T1);

    await forgetBout('m1');

    expect(await db.reads.get(keptOrdersKey('m1'))).toBeUndefined();
    expect(await keptPairOf('m2', TEAMS)).toEqual(pair());
  });
});
