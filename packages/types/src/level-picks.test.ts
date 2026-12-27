import { describe, expect, it } from 'vitest';
import { levelRuns, pickedParts, withPicks, type LevelPick } from './level-picks';

const seats = (...groups: string[][]): LevelPick => ({ kind: 'seats', groups });
const places = (...groups: string[][]): LevelPick => ({ kind: 'places', groups });
const alone = (...ids: string[]) => ids.map((id) => ({ entrantIds: [id], shared: false }));

describe('pickedParts', () => {
  it('leaves level entrants together, with no answer, when nobody picked', () => {
    expect(pickedParts(['alice', 'zoe'], [])).toEqual([
      { entrantIds: ['alice', 'zoe'], shared: false },
    ]);
  });

  it('puts them in the picked order, or together on one place', () => {
    expect(pickedParts(['alice', 'zoe'], [places(['zoe'], ['alice'])])).toEqual(
      alone('zoe', 'alice'),
    );
    expect(pickedParts(['alice', 'zoe'], [places(['alice', 'zoe'])])).toEqual([
      { entrantIds: ['alice', 'zoe'], shared: true },
    ]);
  });

  // Léa takes the last seat; Marc and Tom stay out, and nobody said which of them is 9th.
  it('knows that the seats say nothing about those who stay out', () => {
    const picks = [seats(['lea'], ['marc', 'tom'])];
    expect(pickedParts(['lea', 'marc', 'tom'], picks)).toEqual([
      ...alone('lea'),
      { entrantIds: ['marc', 'tom'], shared: false },
    ]);
    const later = [places(['tom'], ['marc']), ...picks];
    expect(pickedParts(['lea', 'marc', 'tom'], later)).toEqual(alone('lea', 'tom', 'marc'));
  });

  it('asks again when a corrected result put somebody else in the run', () => {
    expect(pickedParts(['alice', 'ben', 'zoe'], [places(['zoe'], ['alice'])])).toEqual([
      { entrantIds: ['alice', 'ben', 'zoe'], shared: false },
    ]);
  });

  it('keeps the answer for some of those it named, once another left the run', () => {
    const picks = [places(['zoe'], ['ben'], ['alice'])];
    expect(pickedParts(['alice', 'zoe'], picks)).toEqual(alone('zoe', 'alice'));
  });

  it('takes the newest answer', () => {
    const picks = [places(['alice'], ['zoe']), places(['alice', 'zoe'])];
    expect(pickedParts(['alice', 'zoe'], picks)).toEqual(alone('alice', 'zoe'));
    expect(pickedParts(['alice', 'zoe'], [...picks].reverse())[0]!.shared).toBe(true);
  });
});

describe('withPicks', () => {
  const row = (entrantId: string, rank: number, levelWithAbove = false) => ({
    entrantId,
    rank,
    levelWithAbove,
  });
  const ROWS = [
    row('ann', 1),
    row('alice', 2),
    row('ben', 3, true),
    row('zoe', 4, true),
    row('tom', 5),
  ];

  it('finds the runs', () => {
    expect(levelRuns(ROWS).map((run) => run.map((r) => r.entrantId))).toEqual([
      ['ann'],
      ['alice', 'ben', 'zoe'],
      ['tom'],
    ]);
  });

  it('moves the rows of a run and no rank, and says who is level still', () => {
    expect(withPicks(ROWS, [seats(['zoe'], ['alice', 'ben'])])).toEqual([
      { ...row('ann', 1), levelRank: 1 },
      { ...row('zoe', 2), levelRank: 2 },
      { ...row('alice', 3), levelRank: 2 },
      { ...row('ben', 4, true), levelRank: 2 },
      { ...row('tom', 5), levelRank: 5 },
    ]);
  });

  it('moves nobody with no pick, and says who was level', () => {
    const picked = withPicks(ROWS, []);
    expect(picked).toMatchObject(ROWS);
    expect(picked.map((r) => r.levelRank)).toEqual([1, 2, 2, 2, 5]);
  });
});
