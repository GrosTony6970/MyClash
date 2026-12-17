/**
 * The members body's `accept` list ("Save and accept", slice 7a Call 15) is bounded by the one
 * owner of the bounds (Call 40), as "Accept as it is" is: one rule per kind, so at most as many
 * kinds as there are.
 */
import { TEAM_RULE_BOUNDS } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import { DrawTeamsDto, ReplaceTeamMembersDto } from './teams.dto';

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

/** "Draw teams" (slice 5): the people ticked, each once, 1 to 200, in one of two modes. */
describe('DrawTeamsDto', () => {
  const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
  const draw = (personIds: string[], mode = 'order') =>
    DrawTeamsDto.schema.safeParse({ personIds, mode }).success;

  it('takes 1 to 200 people, each once', () => {
    expect(draw([id(1)])).toBe(true);
    expect(draw(Array.from({ length: 200 }, (_, i) => id(i)))).toBe(true);
    expect(draw([])).toBe(false);
    expect(draw(Array.from({ length: 201 }, (_, i) => id(i)))).toBe(false);
  });

  it('refuses a Person ticked twice, and a mode it does not know', () => {
    expect(draw([id(1), id(2), id(1)])).toBe(false);
    expect(draw([id(1)], 'random')).toBe(true);
    expect(draw([id(1)], 'rating')).toBe(false);
  });
});
