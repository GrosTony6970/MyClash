/**
 * "Credit red 2 points" (ruling 2054) through the pad's queue: written on the tablet before any
 * network call, sent behind to its own door, held in Review when the server refuses it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import 'fake-indexeddb/auto';
import { DEFAULT_SCORING_CONFIG } from '@myclash/types';
import { discardQuestion, entryLabel, heldRowNotice, heldWhoLine } from '../lib/held-hit';
import { heldReason } from '../lib/refusal-copy';
import { queueCorrection } from './correction-queue';
import { db, holdsItsBout, isSheetEntry, isTap, sheetKindOf } from './db';
import { getAllPending, getRejected } from './outbox';
import { pendingRowsForMatch } from './pending-events';
import { SyncEngine } from './sync';

const API_URL = 'http://localhost:4000';
const t = (key: string, values?: Record<string, string | number>) =>
  values ? `${key} ${JSON.stringify(values)}` : key;
const RED = '0f6c2a9e-1b8d-4c3e-9a51-6d2f7e8b9c01';
const CORRECTION = {
  matchId: 'm1',
  sequence: 4,
  side: { kind: 'registration', id: RED },
  points: 2,
  clockTimeMs: 61_000,
  round: 1,
  bout: { label: 'LSW-P1-M3', red: 'Dupont', blue: 'Martin' },
  cardedColor: 'red',
} as const;

beforeEach(async () => {
  await Promise.all([db.outbox.clear(), db.synced.clear(), db.rejected.clear()]);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

type Sent = { path: string; body: Record<string, unknown> };
/** The server: each POST answered by `answer`; every list is `listed`. */
function server(answer: (nth: number) => Response, listed: unknown[] = []): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method !== 'POST') return Response.json(listed);
      sent.push({
        path: url.replace(`${API_URL}/api/v1`, ''),
        body: JSON.parse(init.body ?? '{}') as Record<string, unknown>,
      });
      return answer(sent.length);
    }),
  );
  return sent;
}
const refused = (code: string) => () => Response.json({ message: 'no', code }, { status: 409 });

const shown = async () =>
  pendingRowsForMatch({
    entries: await getAllPending(),
    config: DEFAULT_SCORING_CONFIG,
    scoringUnit: 'points',
    serverExchanges: [],
    serverPenalties: [],
    serverCorrections: [],
    serverProtests: [],
  });

describe('a score correction kept on the tablet', () => {
  it('is an entry of the sheet that holds its bout, and no tap', () => {
    const row = { kind: 'correction' as const };
    expect([sheetKindOf(row), isSheetEntry(row), holdsItsBout(row), isTap(row)]).toEqual([
      'correction',
      true,
      true,
      false,
    ]);
  });

  it('is a row of its own in the history, never a clean hit', async () => {
    await queueCorrection(CORRECTION);
    const rows = await shown();
    expect(rows.exchanges).toEqual([]);
    expect(rows.corrections).toEqual([
      expect.objectContaining({ registration_id: RED, team_id: null, points: 2, round_number: 1 }),
    ]);
  });

  it('goes once to its own door, with its side, its points and no reason', async () => {
    const sent = server(() => Response.json({ id: 'k-1' }, { status: 201 }));
    await queueCorrection(CORRECTION);
    const [row] = await getAllPending();
    await new SyncEngine(API_URL).drain();

    expect(sent).toEqual([
      {
        path: '/matches/m1/score-corrections',
        body: {
          clientUuid: row!.clientUuid,
          sequence: 4,
          registrationId: RED,
          points: 2,
          occurredAt: row!.occurredAt,
          sentAt: expect.any(String),
          clockTimeMs: 61_000,
        },
      },
    ]);
    expect(await getAllPending()).toEqual([]);
  });

  it('of a team names the team, and no member of it', async () => {
    const sent = server(() => Response.json({ id: 'k-1' }, { status: 201 }));
    await db.reads.put({
      path: 'lineups/m1',
      body: [{ team_id: 'lyon', turn: 1, position: 1, team_slot_id: 'anna', voided: false }],
      fetchedAt: 1,
    });
    await queueCorrection({ ...CORRECTION, side: { kind: 'team', id: 'lyon' } });
    await new SyncEngine(API_URL).drain();
    expect(sent[0]!.body).toMatchObject({ teamId: 'lyon', points: 2 });
    expect(Object.keys(sent[0]!.body)).not.toEqual(expect.arrayContaining(['stamp']));
  });

  it('takes a free number from the four lists when its own is taken', async () => {
    const sent = server(
      (nth) =>
        nth === 1
          ? Response.json({ message: 'taken' }, { status: 400 })
          : Response.json({ id: 'k-1' }, { status: 201 }),
      [{ sequence: 9 }],
    );
    await queueCorrection(CORRECTION);
    await new SyncEngine(API_URL).drain();
    expect(sent.map(({ body }) => body['sequence'])).toEqual([4, 10]);
  });

  it.each([
    ['correction_later_bout_fought', 'scoring.quarantine.correctionLaterBout'],
    ['match_held_by_forfeit', 'scoring.quarantine.correctionRecordHolds'],
  ])('refused (%s) waits in Review, with whose score, how much and why', async (code, why) => {
    server(refused(code));
    await queueCorrection({ ...CORRECTION, points: -1 });
    await new SyncEngine(API_URL).drain();

    const [held] = await getRejected();
    expect(held).toMatchObject({ kind: 'correction', rejectedCode: code });
    expect(entryLabel(held!, t)).toBe('scoring.quarantine.typeCorrection');
    expect(heldWhoLine(held!, t)).toBe(
      'scoring.quarantine.correctionFor {"who":"Dupont","points":"-1"}',
    );
    expect(heldReason(held!, t)).toBe(why);
    expect(heldRowNotice([held!].find(holdsItsBout), t)).toMatch(/^scoring\.clock\.entryHeld /);
    expect(discardQuestion(held!, t).title).toBe('scoring.quarantine.discardCorrectionTitle');
  });
});
