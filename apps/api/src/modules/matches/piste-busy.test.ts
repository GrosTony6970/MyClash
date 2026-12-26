import { describe, expect, it } from 'vitest';
import { pisteBusy } from './piste-busy';

const clash = { liceId: 'lice-1', matchId: 'm-2', conflictingMatchId: 'm-1' };

describe('the refusal of a busy piste', () => {
  it('carries a code and the ids as facts, and says no id', () => {
    const refusal = pisteBusy([clash], 'pending');
    expect(refusal.getResponse()).toEqual({
      code: 'piste_busy',
      message:
        'Piste already busy: this bout overlaps another one on the same piste at the same time. ' +
        'Move one of them, or clear the piste first.',
      matchId: 'm-2',
      conflictingMatchId: 'm-1',
      liceId: 'lice-1',
      count: 1,
    });
  });

  it('says how many more when a batch collides in several places', () => {
    const refusal = pisteBusy([clash, { ...clash, matchId: 'm-3' }], 'pending');
    expect(refusal.message).toContain('1 more');
    expect(refusal.getResponse()).toMatchObject({ count: 2 });
  });

  it('has no bout to name for one that is not made yet', () => {
    expect(pisteBusy([{ ...clash, matchId: 'pending' }], 'pending').getResponse()).toMatchObject({
      matchId: null,
    });
  });
});
