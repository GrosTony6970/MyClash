/**
 * A held change of fighter holds only itself, and nothing holds it (slice 2b, call 1, ruling
 * 1192): one test per reader of `holdsItsBout`. The bout's screen and the inbox are told the same.
 */
import 'fake-indexeddb/auto';
import { createTranslator } from '@myclash/i18n/runtime';
import { messages } from '@myclash/i18n/staff';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { boutEntryCount, heldRowNotice } from '../lib/held-hit';
import { syncBarLabel, syncPhaseOf } from '../lib/sync-bar';
import { db, holdsItsBout, type RejectedEntry } from './db';
import { getRejected, quarantine } from './outbox';
import {
  boutsBehindHeldRow,
  discardBoutOf,
  freeToSend,
  holdsBack,
  waitingBehind,
} from './press-queue';
import { SyncEngine, type SyncState } from './sync';
import { LYON, addLineup, clearAll } from './sync.lineup.fixtures';
import {
  API_URL,
  OFFLINE,
  addHit,
  addPress,
  heldRows,
  mockServer,
  queued,
  refused,
  type Answer,
} from './sync.press.fixtures';

beforeEach(clearAll);

const FAULT: Answer = { status: 500, body: {} };
const LINEUP = `lineups m1 ${LYON} 1 1`;
const en = createTranslator(messages.en);
const fr = createTranslator(messages.fr);

/** A change of fighter of m1, held in the inbox. */
async function heldLineup(): Promise<RejectedEntry> {
  const row = await addLineup();
  await quarantine(row.id!, 'refused', 'lineup_not_a_side');
  return (await getRejected()).find((held) => held.clientUuid === row.clientUuid)!;
}

/** A hit of m1, held in the inbox. */
async function heldHit(): Promise<RejectedEntry> {
  const id = await addHit('m1');
  const { clientUuid } = (await db.outbox.get(id))!;
  await quarantine(id, 'refused', 'match_locked');
  return (await getRejected()).find((held) => held.clientUuid === clientUuid)!;
}

describe('BoutOrder: a change of fighter stands apart from its bout’s order', () => {
  it('a change behind a held hit of its bout is sent', async () => {
    await heldHit();
    await addLineup();
    const { calls } = mockServer();
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual([LINEUP]);
  });

  it('a hit behind a held change of its bout is sent, held before the pass or in it', async () => {
    await heldLineup();
    await addLineup({ teamId: 'team-paris', teamName: 'Paris' });
    await addHit('m1');
    const { calls } = mockServer((call) =>
      call.startsWith('lineups') ? refused(400, 'x') : undefined,
    );
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual([`lineups m1 team-paris 1 1`, 'exchanges m1']);
    expect(await heldRows()).toEqual([`lineup ${LYON} 1 1`, 'lineup team-paris 1 1']);
  });

  it('a change behind a hit that failed this pass is sent', async () => {
    await addHit('m1');
    await addLineup();
    const { calls } = mockServer((call) => (call === 'exchanges m1' ? FAULT : undefined));
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual(['exchanges m1', LINEUP]);
  });

  it('a hit and a Start behind a change that failed this pass are sent', async () => {
    await addLineup();
    await addPress('start', 'm1');
    await addHit('m1');
    const { calls } = mockServer((call) => (call === LINEUP ? FAULT : undefined));
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual([LINEUP, 'clock m1 start', 'exchanges m1']);
  });

  it('a Start behind a change that met no network is sent', async () => {
    await addLineup();
    await addPress('start', 'm1');
    const { calls } = mockServer((call) => (call === LINEUP ? OFFLINE : undefined));
    await new SyncEngine(API_URL).drain();
    expect(calls).toEqual([LINEUP, 'clock m1 start']);
  });
});

describe('the inbox’s readers of a held change', () => {
  it('boutsBehindHeldRow: a held change adds no bout', async () => {
    await heldLineup();
    expect([...(await boutsBehindHeldRow())]).toEqual([]);
  });

  it('waitingBehind and holdsBack: a held change holds back nothing', async () => {
    const held = await heldLineup();
    await addHit('m1');
    expect(await waitingBehind(held)).toBe(0);
    expect(await holdsBack(held.id!)).toBe(false);
  });

  it('waitingBehind: a queued change does not wait behind a held hit', async () => {
    const hit = await heldHit();
    await addLineup();
    await addHit('m1');
    expect(await waitingBehind(hit)).toBe(1);
  });

  it('discardBoutOf: a held change takes only itself', async () => {
    const held = await heldLineup();
    await heldHit();
    await addHit('m1');
    expect(await discardBoutOf(held.id!)).toBe(1);
    expect(await heldRows()).toEqual(['hit']);
    expect(await queued()).toEqual(['hit']);
  });

  it('discardBoutOf: "Discard all" of a held hit’s bout leaves its changes, held and queued', async () => {
    await heldLineup();
    const hit = await heldHit();
    await addLineup({ turn: 2 });
    await addHit('m1');
    expect(await discardBoutOf(hit.id!)).toBe(2);
    expect(await heldRows()).toEqual([`lineup ${LYON} 1 1`]);
    expect(await queued()).toEqual([`lineup ${LYON} 2 1`]);
  });

  it('boutEntryCount: the question names the number discardBoutOf deletes, the change stays', async () => {
    await heldLineup();
    const hit = await heldHit();
    await addHit('m1');
    await addPress('end', 'm1');
    await addLineup({ turn: 2 });
    const count = boutEntryCount(hit, await getRejected(), await waitingBehind(hit));

    expect(count).toBe(3);
    expect(await discardBoutOf(hit.id!)).toBe(count);
    expect(await heldRows()).toEqual([`lineup ${LYON} 1 1`]);
  });
});

describe('freeToSend: a change of fighter is always free', () => {
  it('a bout whose only held row is a change still counts its rows as free', async () => {
    const held = await heldLineup();
    await addHit('m1');
    expect(await freeToSend([held])).toBe(1);
  });

  // T1 review: the bar's Retry and the automatic retry (ruling 954) fire for it.
  it('a queued change of a bout that holds a held hit is counted free', async () => {
    const hit = await heldHit();
    await addHit('m1');
    await addLineup();
    expect(await freeToSend([hit])).toBe(1);
  });
});

describe('the clock notice of the bout’s screen', () => {
  it('a held change alone gives none; with a held hit after it, the notice names the hit', async () => {
    const lineup = await heldLineup();
    const hit = await heldHit();

    expect(heldRowNotice([lineup].find(holdsItsBout), en)).toBeNull();
    const notice = heldRowNotice([lineup, hit].find(holdsItsBout), en);
    expect(notice).toContain(en('scoring.clock.entryHeld'));
    expect(notice).toContain(en('scoring.clock.pressHeldWaits'));
  });

  it('refuses a change of fighter at compile time; its first sentence has no lineup case', () => {
    const lineup = { kind: 'lineup' as const, rejectedReason: 'refused' };
    // @ts-expect-error a change of fighter holds nothing: no notice is said of it
    heldRowNotice(lineup, en);
    const source = readFileSync(join(__dirname, '..', 'lib', 'held-hit.ts'), 'utf8');
    // The notice's sentence alone: the inbox's one-word label (`entryLabel`) names a change.
    const heldWhat = /\nfunction heldWhat\([\s\S]*?\n}\n/.exec(source)?.[0];
    expect(heldWhat).toContain("case 'protest'");
    expect(heldWhat).not.toContain("case 'lineup'");
    const view = readFileSync(join(__dirname, '..', 'components', 'MatchView.tsx'), 'utf8');
    expect(view).toContain('heldRowNotice(padClock.heldRows.find(holdsItsBout), t, plan.duels)');
  });
});

describe('the sync bar', () => {
  const label = (rejected: number, presses: number, bouts: number, t = en) =>
    syncBarLabel('error', rejected, t, 0, presses, bouts);

  it('only a held change: its own words, never "the rest of the match waits"', () => {
    expect(label(1, 0, 0)).toBe(
      '⚠ A CHANGE OF FIGHTER OR THE ORDERS WERE NOT RECORDED. OPEN REVIEW',
    );
    expect(label(1, 0, 0, fr)).toBe(
      "⚠ UN CHANGEMENT DE COMBATTANT OU LES ORDRES N'ONT PAS ÉTÉ ENREGISTRÉS. OUVREZ EXAMINER",
    );
    expect(label(1, 0, 0)).not.toContain('WAITS');
    expect(syncBarLabel('offline', 1, en, 0, 0, 0)).toBe(
      `⚠ A CHANGE OF FIGHTER OR THE ORDERS WERE NOT RECORDED. OPEN REVIEW · ${en('scoring.lice.noConnectionToo')}`,
    );
  });

  it('a held hit and a held change: the hit is counted, one', () => {
    expect(label(2, 0, 1)).toBe('⚠ 1 HIT NOT RECORDED - THE REST OF THE MATCH WAITS. OPEN REVIEW');
    expect(label(2, 0, 1, fr)).toBe(
      `⚠ ${fr('scoring.lice.hitsRefused', { count: '1', plural: '' })}`,
    );
  });

  it('a held press is still said first', () => {
    expect(label(2, 1, 1)).toBe(`⚠ ${en('scoring.lice.pressRefused')}`);
    expect(label(2, 1, 1, fr)).toBe(`⚠ ${fr('scoring.lice.pressRefused')}`);
  });

  it('the engine counts no held change among the rows that hold their bout', async () => {
    await heldLineup();
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.refreshState();

    const state = states.at(-1)!;
    expect(state).toMatchObject({ status: 'error', rejectedCount: 1, heldBoutCount: 0 });
    const phase = syncPhaseOf('online', state.status);
    expect(
      syncBarLabel(phase, 1, en, state.pendingCount, state.heldPressCount, state.heldBoutCount),
    ).toBe('⚠ A CHANGE OF FIGHTER OR THE ORDERS WERE NOT RECORDED. OPEN REVIEW');
  });

  // The bar's Retry and the automatic retry read it (`SyncBar.tsx`, `retry-after-error.ts`).
  it('the engine counts a queued change of a waiting bout as free', async () => {
    await heldHit();
    await addLineup();
    const engine = new SyncEngine(API_URL);
    const states: SyncState[] = [];
    engine.subscribe((state) => states.push(state));

    await engine.refreshState();

    expect(states.at(-1)).toMatchObject({ pendingCount: 1, freeCount: 1 });
  });
});
