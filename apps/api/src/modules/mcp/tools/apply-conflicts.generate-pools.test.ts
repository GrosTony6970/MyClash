import { describe, expect, it } from 'vitest';
import { poolPhaseExists } from '../../phases/pool-rounds/generate-pools-write';
import { laterRoundDrawn } from '../../phases/pool-rounds/round-locks';
import { ourConflict } from './apply-conflicts';

/**
 * Two drafts that generate the Pools are applied at once. The second wrote nothing, and Claude said
 * "Part of it may have run". Each refusal here is the owner's own, so a code renamed there goes red.
 */
const REFUSALS = [
  [
    poolPhaseExists(),
    'This Tournament already has its Pools, and they were not changed. Look at them on the Pools page of MyClash.',
  ],
  [laterRoundDrawn(1), 'A later pool round is drawn: the Pools of round 1 no longer change.'],
] as const;

describe('a Generate Pools draft that wrote nothing', () => {
  it.each(REFUSALS)('%s is said in its own words', (refusal, words) => {
    expect(ourConflict(refusal, ['generate_pools'])).toEqual({ refusal: words });
  });

  it('a draft of another kind does not pass "the Pools exist"', () => {
    expect(ourConflict(poolPhaseExists(), ['generate_bracket'])).toBeNull();
  });
});
