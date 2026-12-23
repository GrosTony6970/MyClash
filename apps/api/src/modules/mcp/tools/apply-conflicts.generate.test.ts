import { describe, expect, it } from 'vitest';
import { poolPhaseExists } from '../../phases/pool-rounds/generate-pools-write';
import { laterRoundDrawn } from '../../phases/pool-rounds/round-locks';
import { bracketExists, writeGeneratedBracket } from '../../phases/generate-bracket-write';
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

/** The same for the bracket (ruling 1087): another organiser pressed first, or changed it meanwhile. */
describe('a Generate Bracket draft that wrote nothing', () => {
  /** What the write throws when the bracket it replaces is gone. */
  const changedMeanwhile = () =>
    writeGeneratedBracket(
      { rpc: () => Promise.resolve({ data: { answer: 'stale' }, error: null }) } as never,
      {} as never,
      false,
    ).catch((thrown: unknown) => thrown);

  it('the bracket exists: said in its own words', () => {
    expect(ourConflict(bracketExists(), ['generate_bracket'])).toEqual({
      refusal:
        'This Tournament already has its bracket, and it was not changed. Look at it on the Bracket page of MyClash.',
    });
  });

  it('another write came first: said in its own words', async () => {
    expect(ourConflict(await changedMeanwhile(), ['generate_bracket'])).toEqual({
      refusal:
        'Somebody else was changing this Tournament at that moment, so nothing was changed. Look at its bracket, then ask for a new draft.',
    });
  });

  it('a draft of another kind passes neither', async () => {
    expect(ourConflict(bracketExists(), ['generate_pools'])).toBeNull();
    expect(ourConflict(await changedMeanwhile(), ['generate_pools'])).toBeNull();
  });
});
