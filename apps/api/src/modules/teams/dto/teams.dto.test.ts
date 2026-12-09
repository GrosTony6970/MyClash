/**
 * The members body's `accept` list ("Save and accept", slice 7a Call 15) is bounded by the one
 * owner of the bounds (Call 40), as "Accept as it is" is: one rule per kind, so at most as many
 * kinds as there are.
 */
import { TEAM_RULE_BOUNDS } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { ReplaceTeamMembersDto } from './teams.dto';

const body = (accept: string[]) => ({
  size: 1,
  seats: [],
  reserves: [],
  captainPersonId: null,
  accept,
});

describe('ReplaceTeamMembersDto: accept', () => {
  it('takes as many kinds as the bound, and refuses one more', () => {
    const at = Array.from({ length: TEAM_RULE_BOUNDS.rules.max }, () => 'club_same');
    expect(ReplaceTeamMembersDto.schema.safeParse(body(at)).success).toBe(true);
    expect(ReplaceTeamMembersDto.schema.safeParse(body([...at, 'size'])).success).toBe(false);
  });
});
