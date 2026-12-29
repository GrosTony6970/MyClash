/**
 * The readiness row "Team rules" under a women rule (slice 7b, C12): the row is one of C12's
 * other doors. It counts a team the women rule breaks, and its values stay two counts: no kind, no
 * name, no gender reaches a member who may not read contact fields.
 *
 * The story: Marc's Event holds "Team Longsword", "at least one woman on the seats", 2 seats a team.
 * - Lyon: Anna and Ben, both men. Breaks the women rule, and no other rule.
 * - Paris: Eve, a woman, and Fay, a man. Meets.
 * - Nantes: Zoé, whose gender is not known, and Hugo, a man. Misses data.
 */
import { describe, expect, it, vi } from 'vitest';
import type { TeamRule } from '@myclash/types/team-rules';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { EventsService } from './events.service';

const T = 't-team';
const WOMEN: TeamRule[] = [{ kind: 'women', min: 1 }];

const slot = (person: string, position: number) => ({
  id: `s-${person}`,
  position,
  person_id: person,
  is_captain: false,
  retired_at: null,
  persons: {
    given_name: person,
    family_name: 'Test',
    global_person_id: null,
    hema_ratings_id: null,
    global_persons: null,
  },
});
const team = (id: string, people: string[]) => ({
  id,
  tournament_id: T,
  name: id,
  slug: id,
  size: 2,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: people.map((person, index) => slot(person, index + 1)),
});
const person = (id: string, gender: string | null) => ({
  id,
  event_id: 'e1',
  club_id: null,
  hema_ratings_id: null,
  global_person_id: null,
  gender_category: gender,
  claimed_by_user_id: null,
  global_persons: null,
});

const TEAM_LONGSWORD = {
  id: T,
  event_id: 'e1',
  slug: T,
  name: 'Team Longsword',
  status: 'draft',
  color: null,
  ruleset_code: 'TF_v1',
  max_participants: null,
  max_waitlist: null,
  entrant_kind: 'team',
  sort_order: 1,
  weapon: 'longsword',
  team_rules: WOMEN,
  ruleset_config: null,
};

async function teamRulesRow(teams: ReturnType<typeof team>[]) {
  const db = mockSupabase({
    events: { rows: [{ id: 'e1', organization_id: 'org-1', status: 'draft' }] },
    tournaments: { rows: [TEAM_LONGSWORD] },
    registrations: { rows: [] },
    teams: { rows: teams },
    persons: {
      rows: [
        person('anna', 'man'),
        person('ben', 'man'),
        person('eve', 'woman'),
        person('fay', 'man'),
        person('zoe', null),
        person('hugo', 'man'),
      ],
    },
    team_member_ratings: { rows: [] },
    team_rule_exceptions: { rows: [] },
    matches: { rows: [] },
    phases: { rows: [] },
    lices: { rows: [] },
    event_staff_lice_assignments: { rows: [] },
  });
  const assertOrgRole = vi.fn(async () => undefined);
  const service = new EventsService(
    db as never,
    { assertOrgRole } as never,
    {} as never,
    createRulesetRegistry(),
    undefined,
    {} as never,
  );
  const { checks } = await service.getEventReadiness('e1', 'u1');
  return checks.filter((check) => check.key === 'teamRules');
}

describe('the readiness row "Team rules" under a women rule (C12)', () => {
  it('Lyon, broken by the women rule alone, counts in broken; Paris meets', async () => {
    const rows = await teamRulesRow([team('lyon', ['anna', 'ben']), team('paris', ['eve', 'fay'])]);
    expect(rows).toEqual([
      { key: 'teamRules', level: 'warn', values: { broken: 1, missing: 0 }, tournamentId: T },
    ]);
  });

  it('Nantes, with Zoé not known, counts in missing', async () => {
    const rows = await teamRulesRow([team('nantes', ['zoe', 'hugo'])]);
    expect(rows[0]?.values).toEqual({ broken: 0, missing: 1 });
  });

  it('its values are the two counts only: no kind, no name, no gender', async () => {
    const [row] = await teamRulesRow([
      team('lyon', ['anna', 'ben']),
      team('nantes', ['zoe', 'hugo']),
    ]);
    expect(Object.keys(row?.values ?? {}).sort()).toEqual(['broken', 'missing']);
    expect(JSON.stringify(row)).not.toMatch(/women|zoe|lyon|nantes|woman/);
  });
});
