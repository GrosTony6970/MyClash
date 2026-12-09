/**
 * The keys of an acceptance (slice 7a, Call 5, ruling 1316): one function pairs the roster key and
 * the rule key with the cap's count, for the evaluator and both doors that store an acceptance.
 */
import type { TeamRule } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { factsOf } from './composition.fixtures';
import { acceptanceKeysOf, rosterKeyOf } from './keys';

const CAP: TeamRule = { kind: 'team_rating_total', max: 4500, unratedAs: 1000 };

/** Lyon of 3 seats whose series fights 4 duels a bout: the cap sums the best 4. */
const lyon = factsOf({
  size: 3,
  seats: [{ name: 'Anna' }, { name: 'Ben' }, { name: 'Paul' }],
  mostDuels: 4,
});

describe('acceptanceKeysOf', () => {
  it("the cap's rule key counts max(seats, most duels): 4, not the 3 seats", () => {
    expect(acceptanceKeysOf(CAP, lyon)).toEqual({
      rosterKey: rosterKeyOf(lyon),
      ruleKey: 'team_rating_total|max=4500|unratedAs=1000|count=4',
    });
  });

  it('another kind carries no count', () => {
    expect(acceptanceKeysOf({ kind: 'club_same', min: 3 }, lyon).ruleKey).toBe('club_same|min=3');
  });
});
