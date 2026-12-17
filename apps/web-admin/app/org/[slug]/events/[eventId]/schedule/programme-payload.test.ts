import { describe, expect, it } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import { savedBlockOf } from './programme-payload';

const ROUND_2: ProgrammeBlock = {
  id: 'bar-2',
  eventId: 'e1',
  dayIndex: 0,
  sortOrder: 1,
  blockType: 'competition',
  label: 'Longsword — Pools, round 2',
  competitionId: 't-1',
  competitionName: 'Longsword',
  nameKind: null,
  competitionPhase: 'pool',
  competitionRound: 2,
  // Read with the block, never sent back: the DTO refuses it (`.strict()`).
  competitionRounds: 2,
  workshopId: null,
  liceCount: 2,
  startTime: '13:30',
  endTime: '16:00',
  colorHex: null,
  generatedAt: null,
  estimated: false,
};

describe('savedBlockOf', () => {
  it("sends a Pools bar's round back, and no server-only field (0314)", () => {
    expect(savedBlockOf(ROUND_2)).toEqual({
      id: 'bar-2',
      dayIndex: 0,
      sortOrder: 1,
      blockType: 'competition',
      label: 'Longsword — Pools, round 2',
      nameKind: null,
      competitionId: 't-1',
      competitionPhase: 'pool',
      competitionRound: 2,
      workshopId: null,
      liceCount: 2,
      startTime: '13:30',
      endTime: '16:00',
      colorHex: null,
    });
  });
});
