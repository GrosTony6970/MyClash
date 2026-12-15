import { describe, expect, it } from 'vitest';
import type { AssignmentBoardPool } from '../../referees/_components/useAssignmentBoard';
import { poolsOfRound } from './round-pools';

const unit = (id: string, over: Partial<AssignmentBoardPool> = {}) =>
  ({ id, tournamentId: 't1', kind: 'pool', ...over }) as AssignmentBoardPool;

const BOARD = [
  unit('pool-1', { poolRound: 1 }),
  unit('pool-2', { poolRound: 2 }),
  unit('pool-old'),
  unit('bracket', { kind: 'bracket' }),
  unit('other', { tournamentId: 't2', poolRound: 2 }),
];

describe('the Pools the referee tab staffs', () => {
  it("round 2: the Tournament's Pools of round 2 only", () => {
    expect(poolsOfRound(BOARD, 't1', 2).map((p) => p.id)).toEqual(['pool-2']);
  });

  it('round 1: a Pool that names no round reads as round 1; no bracket unit', () => {
    expect(poolsOfRound(BOARD, 't1', 1).map((p) => p.id)).toEqual(['pool-1', 'pool-old']);
  });
});
