/**
 * A Tournament save's team rules against its default size and its weapon (slice 7a, Calls 4, 39).
 *
 * The story: Marc runs "Team Longsword". His size rule and his default team size sit on two tabs,
 * the Team rules and Tournament tabs; each save is checked against the other's value in force, and a refused
 * one names the numbers so each tab can say the way out.
 */
import { BadRequestException } from '@nestjs/common';
import type { TeamRule } from '@myclash/types/team-rules';
import { describe, expect, it } from 'vitest';
import type { EntrantKind } from '../../events/tournament-kind';
import { assertTeamRulesFit, type RulesFitBody, type StoredRulesFit } from './rules-fit';

const size = (min?: number, max?: number): TeamRule => ({
  kind: 'size',
  ...(min === undefined ? {} : { min }),
  ...(max === undefined ? {} : { max }),
});
const cap: TeamRule = { kind: 'team_rating_total', max: 6000, unratedAs: 1000 };

const stored = (over: StoredRulesFit = {}): StoredRulesFit => ({
  team_rules: [],
  team_default_size: 3,
  weapon: 'longsword',
  ...over,
});

/** The 400's body, or null when the save fits. */
function refusalOf(row: StoredRulesFit, body: RulesFitBody, entrant: EntrantKind = 'team') {
  try {
    assertTeamRulesFit(entrant, row, body);
    return null;
  } catch (error) {
    expect(error).toBeInstanceOf(BadRequestException);
    return (error as BadRequestException).getResponse();
  }
}

const outside = (min: number, max: number, defaultSize: number) => ({
  code: 'team_default_size_outside_rule',
  message: 'The default team size is outside the size rule.',
  min,
  max,
  defaultSize,
});

describe('the size rule and the default size', () => {
  it('a rule of 3 to 4 with a stored default of 5: refused, with the numbers', () => {
    expect(refusalOf(stored({ team_default_size: 5 }), { teamRules: [size(3, 4)] })).toEqual(
      outside(3, 4, 5),
    );
  });

  it('a Tournament tab save of default 5 under a stored rule of 3 to 4: the same refusal', () => {
    expect(refusalOf(stored({ team_rules: [size(3, 4)] }), { teamDefaultSize: 5 })).toEqual(
      outside(3, 4, 5),
    );
  });

  describe("Marc's two tabs (Call 39): rule 3 to 3 and default 3, he wants 4 to 4 and 4", () => {
    const now = stored({ team_rules: [size(3, 3)], team_default_size: 3 });

    it('the rule 4 to 4 alone: refused, the numbers of the rule SENT', () => {
      expect(refusalOf(now, { teamRules: [size(4, 4)] })).toEqual(outside(4, 4, 3));
    });

    it('the default 4 alone: refused, the numbers of the rule STORED', () => {
      expect(refusalOf(now, { teamDefaultSize: 4 })).toEqual(outside(3, 3, 4));
    });

    it('the way out, three saves: widen the rule, then the default, then narrow it', () => {
      expect(refusalOf(now, { teamRules: [size(3, 4)] })).toBeNull();
      const widened = { ...now, team_rules: [size(3, 4)] };
      expect(refusalOf(widened, { teamDefaultSize: 4 })).toBeNull();
      const moved = { ...widened, team_default_size: 4 };
      expect(refusalOf(moved, { teamRules: [size(4, 4)] })).toBeNull();
    });
  });

  it('a rule with a max only: the absent min is sent as the bound limit, never nothing', () => {
    expect(
      refusalOf(stored({ team_default_size: 5 }), { teamRules: [size(undefined, 4)] }),
    ).toEqual(outside(1, 4, 5));
    expect(refusalOf(stored({ team_default_size: 1 }), { teamRules: [size(2)] })).toEqual(
      outside(2, 10, 1),
    );
  });

  it('a default inside the rule, no default, or no size rule: taken', () => {
    expect(refusalOf(stored({ team_default_size: 4 }), { teamRules: [size(3, 4)] })).toBeNull();
    expect(refusalOf(stored({ team_default_size: null }), { teamRules: [size(3, 4)] })).toBeNull();
    expect(refusalOf(stored({ team_rules: [size(3, 4)] }), { teamDefaultSize: null })).toBeNull();
    expect(refusalOf(stored({ team_default_size: 9 }), { teamRules: [cap] })).toBeNull();
  });

  it('a save that sends neither the rules nor the default size is not held to them', () => {
    const astray = stored({ team_rules: [size(3, 4)], team_default_size: 5 });
    expect(refusalOf(astray, { weapon: 'sabre' })).toBeNull();
  });

  it('an individual Tournament is never held to team rules, whatever its row holds', () => {
    // The same row and body refuse a team Tournament: the kind alone lets it through.
    const row = stored({ team_rules: [size(3, 4)], weapon: null });
    const body = { teamDefaultSize: 5, teamRules: [size(3, 4), cap] };
    expect(refusalOf(row, body, 'team')).toEqual(outside(3, 4, 5));
    expect(refusalOf(row, body, 'individual')).toBeNull();
  });

  it('a stored list that cannot be read, with no list sent: taken (Call 10)', () => {
    expect(refusalOf(stored({ team_rules: {} }), { teamDefaultSize: 5 })).toBeNull();
  });
});

describe('a rating rule needs a weapon (Call 4)', () => {
  it('a rating rule sent while the weapon is empty: refused', () => {
    for (const weapon of [null, '', '  ']) {
      expect(refusalOf(stored({ weapon }), { teamRules: [cap] }), String(weapon)).toEqual({
        code: 'team_rule_needs_weapon',
        message: 'A rating rule needs the Tournament weapon: set the weapon first.',
      });
    }
  });

  it('the weapon sent in the same body counts: taken', () => {
    expect(
      refusalOf(stored({ weapon: null }), { teamRules: [cap], weapon: 'longsword' }),
    ).toBeNull();
  });

  it('a weapon cleared in the same body counts too: refused', () => {
    expect(refusalOf(stored(), { teamRules: [cap], weapon: null })).toMatchObject({
      code: 'team_rule_needs_weapon',
    });
  });

  it('a later removal of the weapon, with no rule sent, is taken', () => {
    expect(refusalOf(stored({ team_rules: [cap] }), { weapon: null })).toBeNull();
  });

  it('a rule that reads no rating needs no weapon', () => {
    expect(
      refusalOf(stored({ weapon: null }), { teamRules: [{ kind: 'reserves', max: 1 }] }),
    ).toBeNull();
  });
});
