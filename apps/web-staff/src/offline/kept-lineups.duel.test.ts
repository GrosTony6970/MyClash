/**
 * The union carries a row's duel (slice 6b, B2a; correction 3): a queued row's, a kept server
 * row's, and none for a row of an API or a pad of before slice 6 (the pair of no duel).
 */
import { duelPairOf } from '@myclash/types/duels';
import { onPisteOf } from '@myclash/types/lineups';
import { describe, expect, it } from 'vitest';
import {
  lineupUnion,
  mergeLineupRows,
  type KeptLineupRow,
  type QueuedLineup,
} from './kept-lineups';

const LYON = 'team-lyon';
const AT = '2026-12-02T10:00:00.000Z';
const LATER = '2026-12-02T10:00:05.000Z';

const row = (over: Partial<KeptLineupRow> = {}): KeptLineupRow => ({
  id: 'lu-1',
  teamId: LYON,
  turn: 1,
  position: 2,
  teamSlotId: 'slot-ben',
  name: 'Ben',
  removed: false,
  occurredAt: AT,
  recordedAt: AT,
  voided: false,
  ...over,
});

const queued = (duel: number | undefined): QueuedLineup => ({
  id: 10,
  clientUuid: 'tap-10',
  createdAt: 2_000,
  occurredAt: AT,
  lineup: {
    teamId: LYON,
    teamName: 'Lyon',
    turn: 1,
    position: 2,
    teamSlotId: 'slot-ben',
    name: 'Ben',
    rewrites: null,
    ...(duel === undefined ? {} : { duel }),
  },
});

describe('the duel of a union row', () => {
  it('a queued row of duel 2 is the pair of duel 2', () => {
    const union = lineupUnion([], [queued(2)]);
    expect(union[0]?.duel).toBe(2);
    expect(duelPairOf(union, LYON, 2)?.teamSlotId).toBe('slot-ben');
  });

  it('a row queued before slice 6 (no duel) is the pair of no duel', () => {
    const union = lineupUnion([], [queued(undefined)]);
    expect(union[0]?.duel).toBeNull();
    expect(onPisteOf(union, LYON)?.teamSlotId).toBe('slot-ben');
  });

  it('a kept server row of duel 2 keeps it through the merge and into the union', () => {
    const kept = mergeLineupRows([], [row({ duel: 2 })]);
    expect(kept[0]?.duel).toBe(2);
    expect(duelPairOf(lineupUnion(kept, []), LYON, 2)?.teamSlotId).toBe('slot-ben');
  });

  it('a kept row of an old API (no duel key) reads as no duel: on the piste, the pair of none', () => {
    const union = lineupUnion([row()], []);
    expect(union[0]?.duel ?? null).toBeNull();
    expect(onPisteOf(union, LYON)?.teamSlotId).toBe('slot-ben');
    expect(duelPairOf(union, LYON, 1)).toBeNull();
  });
});

describe('the local fields through a merge across duels', () => {
  const LOCALS = { tappedAt: 1_000, clientUuid: 'tap-1', outboxId: 7 };

  it('stay when a later copy names the same pick of the same duel, or a relay row as null', () => {
    const [same] = mergeLineupRows(
      [row({ duel: 2, ...LOCALS })],
      [row({ duel: 2, recordedAt: LATER })],
    );
    expect(same).toMatchObject(LOCALS);
    // An old API's copy (no key) and the server's null are the same "no duel".
    const [relay] = mergeLineupRows([row(LOCALS)], [row({ duel: null, recordedAt: LATER })]);
    expect(relay).toMatchObject(LOCALS);
  });

  it('go when the later copy names the same member for another duel (another tablet’s tap)', () => {
    const [kept] = mergeLineupRows(
      [row({ duel: 2, ...LOCALS })],
      [row({ duel: 3, recordedAt: LATER })],
    );
    expect(kept).toEqual(row({ duel: 3, recordedAt: LATER }));
  });
});
