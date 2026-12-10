import { describe, expect, it } from 'vitest';
import type { TeamOutStatus } from '@myclash/types/team-out';
import type { TeamComposition } from '@myclash/types/team-rules';
import {
  breakingTeamNames,
  TEAM_LIST_UNREAD,
  teamRulesLineNeedsTeams,
  teamRulesLineOf,
} from './breaking-teams';

/**
 * A team as the list answers it, judged `verdict`; null: a Tournament with no rule (Call 17).
 * `outStatus`: in by default.
 */
const team = (
  name: string,
  verdict: TeamComposition['verdict'] | null,
  outStatus: TeamOutStatus | null = null,
) => ({
  name,
  composition: verdict === null ? null : { verdict, findings: [], rulesUnreadable: false },
  outStatus,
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

  // Ruling 1347: Marc took Lyon out. It still breaks the rule, but Generate will not draw it.
  it('leaves an out team out, as the readiness row and the drafts line do', () => {
    expect(
      breakingTeamNames([
        team('Lyon', 'breaks', 'withdrawn'),
        team('Metz', 'missing', 'disqualified'),
        team('Paris', 'breaks'),
      ]),
    ).toEqual(['Paris']);
  });

  it('a team with no outStatus, or a word it does not know, reads as in and is named', () => {
    const noKey = { name: 'Nice', composition: team('Nice', 'breaks').composition };
    const unknown = { ...team('Rouen', 'breaks'), outStatus: 'excluded' };
    expect(breakingTeamNames([noKey, unknown] as never)).toEqual(['Nice', 'Rouen']);
  });
});

describe('teamRulesLineOf, the one decision of a team-rules line (banner and settings)', () => {
  const RULES = [{ kind: 'reserves', max: 1 }];
  const read = (teams: ReturnType<typeof team>[]) => ({ loaded: true, loadFailure: null, teams });
  const failed = { loaded: false, loadFailure: { kind: 'network' }, teams: [] };
  const LYON = [team('Lyon', 'breaks'), team('Metz', 'meets')];

  it('no rule: nothing, whatever the list says, and no team read is needed (Call 17)', () => {
    expect(teamRulesLineOf([], read(LYON))).toBeNull();
    expect(teamRulesLineOf([], failed)).toBeNull();
    expect(teamRulesLineNeedsTeams([])).toBe(false);
  });

  it('rules that cannot be read: "not checked", with no team read needed (Call 10)', () => {
    expect(teamRulesLineOf({}, TEAM_LIST_UNREAD)).toBe('notChecked');
    expect(teamRulesLineOf({}, read(LYON))).toBe('notChecked');
    expect(teamRulesLineNeedsTeams({})).toBe(false);
  });

  it('a rule and a failed team read: "not checked", never silence', () => {
    expect(teamRulesLineNeedsTeams(RULES)).toBe(true);
    expect(teamRulesLineOf(RULES, failed)).toBe('notChecked');
  });

  it('a rule: nothing while the list is out, then the names; none breaking → nothing', () => {
    expect(teamRulesLineOf(RULES, TEAM_LIST_UNREAD)).toBeNull();
    expect(teamRulesLineOf(RULES, read(LYON))).toEqual(['Lyon']);
    expect(teamRulesLineOf(RULES, read([team('Metz', 'meets')]))).toBeNull();
  });

  it('only an out team breaks: nothing, the banner and the settings line say nothing', () => {
    const lyonOut = [team('Lyon', 'breaks', 'withdrawn'), team('Metz', 'meets')];
    expect(teamRulesLineOf(RULES, read(lyonOut))).toBeNull();
  });
});
