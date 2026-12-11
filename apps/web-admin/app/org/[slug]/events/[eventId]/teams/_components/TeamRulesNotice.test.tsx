import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiFailure } from '@myclash/api-client';
import type { TeamComposition, TeamRule } from '@myclash/types/team-rules';
import type { TeamWire } from '@myclash/types/team-view';
import { I18nProvider } from '@/i18n/I18nProvider';
import { TeamRulesNotice } from './TeamRulesNotice';

/**
 * The Generate banner (slice 7a T13, Call 23). The story: Team Longsword holds a Club rule. Lyon
 * breaks it, Paris broke it and Marc accepted it as it is, Nantes is not complete. The banner
 * shows only when the stored rules are a non-empty list; it says "not checked" when MyClash could
 * not look, and nothing while the team list loads.
 */

const RULES: TeamRule[] = [{ kind: 'club_same', min: 2 }];
const NOT_CHECKED = 'Team rules could not be checked.';

const team = (name: string, verdict: TeamComposition['verdict']): TeamWire => ({
  id: `team-${name}`,
  tournamentId: 'tt-1',
  name,
  slug: name.toLowerCase(),
  size: 2,
  seed: null,
  color: null,
  logoUrl: null,
  members: [],
  unchecked: false,
  composition: { verdict, findings: [], rulesUnreadable: false },
  outStatus: null,
});
const TEAMS = [team('Lyon', 'breaks'), team('Paris', 'accepted'), team('Nantes', 'incomplete')];

const FAILED: ApiFailure = {
  kind: 'http',
  status: 500,
  detail: 'down',
  code: null,
  details: null,
  validationErrors: null,
};
const loaded = (teams: TeamWire[] = TEAMS) => ({ loaded: true, loadFailure: null, teams });
const loading = { loaded: false, loadFailure: null, teams: [] };
const failed = { loaded: false, loadFailure: FAILED, teams: [] };

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function show(
  rules: unknown,
  list: Parameters<typeof TeamRulesNotice>[0]['list'],
  locale: 'en' | 'fr' = 'en',
) {
  await act(async () => {
    root.render(
      <I18nProvider locale={locale}>
        <TeamRulesNotice rules={rules} list={list} />
      </I18nProvider>,
    );
  });
  return container.querySelector('[role="status"]')?.textContent ?? null;
}

describe('TeamRulesNotice', () => {
  it('names the team that breaks a rule, and not the accepted one', async () => {
    expect(await show(RULES, loaded())).toBe(
      'These teams break a team rule or miss data: Lyon. You can still generate.',
    );
  });

  it('names a team that misses data, in French too', async () => {
    const teams = [team('Lyon', 'breaks'), team('Rennes', 'missing')];
    expect(await show(RULES, loaded(teams), 'fr')).toBe(
      "Ces équipes enfreignent une règle d'équipe ou manquent de données : Lyon, Rennes. Vous pouvez quand même générer.",
    );
  });

  it('says nothing when no team breaks a rule or misses data', async () => {
    expect(await show(RULES, loaded([team('Paris', 'accepted'), team('Nantes', 'meets')]))).toBe(
      null,
    );
  });

  it('a team list read that failed: "Team rules could not be checked"', async () => {
    expect(await show(RULES, failed)).toBe(NOT_CHECKED);
  });

  // Call 17: a Tournament with no rule looks as today, even when its team list could not be read.
  it('rules [] and a failed team list read: no notice', async () => {
    expect(await show([], failed)).toBe(null);
  });

  it('rules held and the team list still loading: no notice', async () => {
    expect(await show(RULES, loading)).toBe(null);
  });

  // Call 10: stored rules that cannot be read are never "no rule".
  it('stored rules {}: "Team rules could not be checked"', async () => {
    expect(await show({}, loaded())).toBe(NOT_CHECKED);
  });
});
