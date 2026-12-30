import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type {
  DisplayMatch,
  ExchangeRow,
  MatchProtest,
  MatchScoreCorrection,
  Penalty,
} from '../types/match-events';
import type { LiveMatchRead } from './live-match-read';
import { sideRowsAfter, type SideRows } from './side-rows';

/**
 * Closing review 4b, M2: the piste TV keeps one board from bout to bout. Bout A's hits must never
 * be drawn under bout B because B's first read of its hits failed.
 */
const A_ROWS: SideRows = {
  matchId: 'bout-a',
  penalties: [{ id: 'p-a' } as Penalty],
  corrections: [{ id: 'c-a' } as MatchScoreCorrection],
  protests: [{ id: 'pr-a' } as MatchProtest],
  exchanges: [{ id: 'x-a' } as ExchangeRow],
  clock: { status: 'halted', activeMs: 40_000, runningFrom: null },
};

type Found = Extract<LiveMatchRead, { ok: true }>;
const found = (id: string, more: Partial<Found> = {}): Found => ({
  ok: true,
  match: { id } as DisplayMatch,
  ...more,
});

describe('sideRowsAfter: what a live scoreboard keeps for a side read that failed', () => {
  it("keeps the same bout's rows for each read that failed", () => {
    const rows = sideRowsAfter(found('bout-a', { exchanges: [] }), 'bout-a', A_ROWS);
    expect(rows).toEqual({ ...A_ROWS, exchanges: [] });
    expect(rows.penalties).toBe(A_ROWS.penalties);
    expect(rows.corrections).toBe(A_ROWS.corrections);
  });

  it("keeps none of another bout's rows: the TV moved on and its reads failed", () => {
    const clock = { status: 'idle', activeMs: 0, runningFrom: null } as const;
    expect(sideRowsAfter(found('bout-b', { clock }), 'bout-b', A_ROWS)).toEqual({
      matchId: 'bout-b',
      penalties: [],
      corrections: [],
      protests: [],
      exchanges: [],
      clock,
    });
    expect(sideRowsAfter(found('bout-b'), 'bout-b', A_ROWS).clock).toBeNull();
  });

  it('is what the hook holds its side rows with', () => {
    const source = readFileSync(join(__dirname, 'useLiveMatch.ts'), 'utf8');
    expect(source).toMatch(/const rows = sideRowsAfter\(read, matchId, sideRows\.current\);/);
    expect(source).not.toMatch(/if \(read\.(penalties|corrections|protests|exchanges|clock)\)/);
  });
});
