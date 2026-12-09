import { describe, expect, it } from 'vitest';
import type { TeamComposition } from '@myclash/types/team-rules';
import {
  breakingTeamNames,
  TEAM_LIST_UNREAD,
  teamRulesLineNeedsTeams,
  teamRulesLineOf,
} from './breaking-teams';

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
});
