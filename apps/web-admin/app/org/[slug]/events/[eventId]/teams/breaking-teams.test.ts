import { describe, expect, it } from 'vitest';
import type { TeamComposition } from '@myclash/types/team-rules';
import { breakingTeamNames } from './breaking-teams';

/** A team as the list answers it, judged `verdict`; null: a Tournament with no rule (Call 17). */
const team = (name: string, verdict: TeamComposition['verdict'] | null) => ({
  name,
  composition: verdict === null ? null : { verdict, findings: [], rulesUnreadable: false },
});

describe('breakingTeamNames, the one filter of "breaks or misses data" on the web', () => {
  it('names the teams that break a rule or miss data, in list order, and no other', () => {
    expect(
      breakingTeamNames([
        team('Lyon', 'breaks'),
        team('Paris', 'accepted'),
        team('Nantes', 'missing'),
        team('Lille', 'incomplete'),
        team('Rennes', null),
        team('Metz', 'meets'),
      ]),
    ).toEqual(['Lyon', 'Nantes']);
  });
});
