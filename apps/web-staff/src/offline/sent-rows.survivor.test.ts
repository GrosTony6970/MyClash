/**
 * The kept body of a sent hit grows who took its points (ruling 1295, "Exact cue, as 3a"; slice 3
 * plan, S6). `keptHitOf` reads the server's answer, its saved row: red took what blue gained
 * (`blue_score_delta`) on `red_position`, blue the other way round (call 19). The answer's number,
 * never the queued row's stamp: the server may clear a stamp (ruling 1183). Only survivor's cue
 * reads it (`lib/survivor-cue.test.ts`); nothing else does (`hooks/sent-hits-swap-only.test.ts`).
 *
 * Lyon (red) fights Paris (blue), "each team on its own, 5 points".
 */
import 'fake-indexeddb/auto';
import {
  DEFAULT_MATCH_FORMAT_CONFIG,
  exchangeDeltas,
  type AfterblowMode,
  type MatchFormatConfig,
} from '@myclash/types';
import type { ExchangeRow } from '@myclash/ui';
import { beforeEach, describe, expect, it } from 'vitest';
import { TEAM_BOUT } from '../hooks/who-starts.fixtures';
import { survivorCueTally } from '../lib/swap-cue';
import { db, type OutboxEntry } from './db';
import { markSynced } from './outbox';
import { keptHitOf, type KeptAnswer, type SentRow } from './sent-rows';
import { addHit, clearStore } from './sync.press.fixtures';

beforeEach(clearStore);

/** A hit as the tablet queued it: Paris strikes first. */
const queued = (over: Partial<OutboxEntry> = {}): OutboxEntry => ({
  clientUuid: 'hit-1',
  matchId: 'm1',
  sequence: 1,
  type: 'clean',
  occurredAt: '2026-12-03T10:00:00.000Z',
  firstStrikerColor: 'blue',
  firstStrikeValue: 1,
  createdAt: 0,
  attempts: 0,
  ...over,
});

/** The server's saved row: its round, what each side gained, the number on each side. */
const answer = (over: KeptAnswer = {}): KeptAnswer => ({
  round_number: 1,
  voided: false,
  red_score_delta: 0,
  blue_score_delta: 1,
  red_position: 1,
  blue_position: 2,
  ...over,
});

describe('keptHitOf keeps who took the points, from the server’s answer', () => {
  it('a clean hit by Paris: Lyon took its value on Lyon’s number', () => {
    expect(keptHitOf(queued(), answer({ blue_score_delta: 3 }))).toEqual({
      round: 1,
      took: { red: { position: 1, points: 3 }, blue: { position: 2, points: 0 } },
    });
  });

  it('an afterblow: both sides took what the other gained', () => {
    const afterblow = queued({ type: 'afterblow', afterblowValue: 1 });
    expect(keptHitOf(afterblow, answer({ red_score_delta: 1, blue_score_delta: 2 }))?.took).toEqual(
      { red: { position: 1, points: 2 }, blue: { position: 2, points: 1 } },
    );
  });

  it('a double: each took what the other gained (nothing, as the server prices it)', () => {
    const double = queued({ type: 'double', firstStrikerColor: undefined });
    expect(keptHitOf(double, answer({ red_score_delta: 0, blue_score_delta: 0 }))?.took).toEqual({
      red: { position: 1, points: 0 },
      blue: { position: 2, points: 0 },
    });
  });

  it('no stamp: the number is null', () => {
    const took = keptHitOf(queued(), answer({ red_position: null, blue_position: null }))?.took;
    expect(took).toEqual({
      red: { position: null, points: 1 },
      blue: { position: null, points: 0 },
    });
  });

  it('the queued row holds a stamp the server cleared (ruling 1183): the number is null', () => {
    const stamped = queued({ redStamp: { teamSlotId: 'slot-foreign', position: 3 } });
    expect(keptHitOf(stamped, answer({ red_position: null }))?.took?.red).toEqual({
      position: null,
      points: 1,
    });
  });

  it('an answer without the fields (an API before the slot stamps, migration 0297): the round only', () => {
    expect(keptHitOf(queued(), { round_number: 1, voided: false })).toEqual({ round: 1 });
    const noNumbers = { round_number: 1, red_score_delta: 0, blue_score_delta: 1 };
    expect(keptHitOf(queued(), noNumbers)).toEqual({ round: 1 });
  });

  it.each([
    ['a card', queued({ kind: 'penalty' })],
    ['a protest', queued({ kind: 'protest' })],
    ['a press', queued({ kind: 'press', pressAction: 'halt' })],
  ])('%s: nothing kept', (_, row) => {
    expect(keptHitOf(row, answer())).toBeNull();
  });

  it('a hit answered voided: nothing kept', () => {
    expect(keptHitOf(queued(), answer({ voided: true }))).toBeNull();
  });

  it('markSynced keeps it in the same transaction', async () => {
    const id = await addHit('m1', 'hit-3');
    await markSynced(id, 'hit-3', 'm1', 7, 'srv-3', undefined, answer({ blue_score_delta: 2 }));
    expect((await db.synced.get('hit-3'))?.sent).toEqual({
      round: 1,
      took: { red: { position: 1, points: 2 }, blue: { position: 2, points: 0 } },
    });
  });
});

describe('a hit counts the same kept or listed: one pricer', () => {
  const OWN_5: MatchFormatConfig = {
    ...DEFAULT_MATCH_FORMAT_CONFIG,
    teamSwap: { count: 'points', every: 5, who: 'own' },
  };
  const match = { ...TEAM_BOUT, status: 'running', currentRound: 1 };
  // Paris (blue) strikes Anna (1) for 3; Anna hits Paris's number 2 back for 1.
  const raw = {
    type: 'afterblow' as const,
    firstStrikerColor: 'blue' as const,
    firstStrikeValue: 3,
    afterblowValue: 1,
  };
  const listed: ExchangeRow = {
    id: 'srv-1',
    client_uuid: 'hit-1',
    sequence: 1,
    type: 'afterblow',
    voided: false,
    occurredAt: '2026-12-03T10:00:00.000Z',
    round_number: 1,
    first_striker_color: 'blue',
    first_strike_value: 3,
    afterblow_value: 1,
    red_position: 1,
    blue_position: 2,
  };
  const rows = (list: ExchangeRow[], sent: SentRow[]) => ({
    activeExchanges: list,
    pendingExchanges: [],
    sentExchanges: sent,
    boutHeld: false,
  });

  it.each(['full', 'deductive'] as AfterblowMode[])('%s afterblows', (afterblowMode) => {
    // The server prices the stored deltas with the same function (`computeDeltas`).
    const gained = exchangeDeltas(raw, afterblowMode, 'points');
    const kept = keptHitOf(
      queued({ type: 'afterblow', afterblowValue: 1, firstStrikeValue: 3 }),
      answer({ red_score_delta: gained.red, blue_score_delta: gained.blue }),
    );
    const bout = { matchFormat: OWN_5, afterblowMode, redTeamSize: 3, blueTeamSize: 3 };
    const sent = [{ clientUuid: 'hit-1', hit: kept!, at: 150 }];
    const shown = { round: 1 };
    expect(survivorCueTally(match, shown, rows([], sent), bout)).toEqual(
      survivorCueTally(match, shown, rows([listed], []), bout),
    );
  });
});
