import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { mockSupabaseFrom, resetHarness, service } from './organizer-ai-assistant.harness';

/**
 * The assistant's Pools and bracket drafts carry the team rules line (slice 7a T14, Call 25):
 * `teamsBreakingRules`, asked once for all the drafts the answer holds (`draftsBreakingTeamRules`,
 * whose stories are `broken-teams.test.ts`'s). The flag rides on the draft as the API answers it.
 *
 * The story: "Team Longsword" allows no Reserve. Lyon holds one (Ben), Paris none. "Team Dagger"
 * holds rules that cannot be read (an archive restored raw). "Longsword" is individual.
 */

const EVENT = 'event-1';
const TEAM_LONGSWORD = '11111111-1111-4111-8111-111111111111';
const TEAM_DAGGER = '22222222-2222-4222-8222-222222222222';
const SOLO = '33333333-3333-4333-8333-333333333333';
const TEAM_SABRE = '44444444-4444-4444-8444-444444444444';
/** The drafts' one Tournament read: the names (call U), with the kind and rules the line reads. */
const NAME_READ = 'id, name, entrant_kind, team_rules';
/** The judge's own read of the rules (`compositionsOf`). */
const JUDGE_READ = 'id, weapon, team_rules, ruleset_config';

const tournament = (id: string, name: string, kind: string, teamRules: unknown) => ({
  id,
  event_id: EVENT,
  name,
  entrant_kind: kind,
  weapon: 'longsword',
  team_rules: teamRules,
  ruleset_config: null,
});

const member = (person: string, position: number | null) => ({
  id: `s-${person}`,
  position,
  person_id: person,
  is_captain: false,
  retired_at: null,
  persons: { given_name: person, family_name: 'Test', global_person_id: null },
});
const team = (name: string, members: unknown[]) => ({
  id: name.toLowerCase(),
  tournament_id: TEAM_LONGSWORD,
  name,
  slug: name.toLowerCase(),
  size: 1,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: members,
});

const poolsDraft = (id: string, tournamentId: string, createdAt: string) => ({
  id,
  event_id: EVENT,
  draft_type: 'pool_plan',
  status: 'ready',
  created_at: createdAt,
  proposed_actions_json: [{ kind: 'generate_pools', tournamentId, poolCount: 2 }],
  events: { organization_id: 'org-1' },
});

/** `more`: drafts and Tournaments a story adds to the three. */
function seeded(
  more: { drafts?: Record<string, unknown>[]; tournaments?: Record<string, unknown>[] } = {},
) {
  const supabase = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Spring Open' }] },
    organizer_ai_assistant_drafts: {
      rows: [
        poolsDraft('d-longsword', TEAM_LONGSWORD, '2026-12-09T10:02:00Z'),
        poolsDraft('d-dagger', TEAM_DAGGER, '2026-12-09T10:01:00Z'),
        poolsDraft('d-solo', SOLO, '2026-12-09T10:00:00Z'),
        ...(more.drafts ?? []),
      ],
    },
    tournaments: {
      rows: [
        tournament(TEAM_LONGSWORD, 'Team Longsword', 'team', [{ kind: 'reserves', max: 0 }]),
        tournament(TEAM_DAGGER, 'Team Dagger', 'team', 'not a list'),
        tournament(SOLO, 'Longsword', 'individual', []),
        ...(more.tournaments ?? []),
      ],
    },
    teams: {
      rows: [
        team('Lyon', [member('anna', 1), member('ben', null)]),
        team('Paris', [member('eve', 1)]),
      ],
    },
    team_member_ratings: { rows: [] },
    team_rule_exceptions: { rows: [] },
  });
  mockSupabaseFrom.mockImplementation((table: string) => supabase.from(table));
  return supabase;
}

const draftOf = (drafts: Array<Record<string, unknown>>, id: string) =>
  drafts.find((draft) => draft['id'] === id);

describe('the Pools drafts of a team Tournament', () => {
  beforeEach(() => resetHarness());

  it('name the teams that break a rule, say "not checked" as null, and stay quiet otherwise', async () => {
    const supabase = seeded();

    const drafts = (await service().listDrafts(EVENT, 'user-1')) as Array<Record<string, unknown>>;

    expect(draftOf(drafts, 'd-longsword')?.['teamsBreakingRules']).toEqual(['Lyon']);
    expect(draftOf(drafts, 'd-dagger')).toHaveProperty('teamsBreakingRules', null);
    expect(draftOf(drafts, 'd-solo')).not.toHaveProperty('teamsBreakingRules');
    // One read of the drafts' Tournaments, for all three drafts, at this Event: the names' read.
    // The line reads its rows and asks no Tournament read of its own; then the judge reads the
    // one Tournament that holds a rule.
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([NAME_READ, JUDGE_READ]);
    expect(filtersFor(supabase.from, 'tournaments', 'eq')).toContainEqual(['event_id', EVENT]);
    expect(filtersFor(supabase.from, 'tournaments', 'in')).toEqual([
      ['id', [TEAM_LONGSWORD, TEAM_DAGGER, SOLO]],
      ['id', [TEAM_LONGSWORD]],
    ]);
  });

  // Call 17, the anti-goal: an individual Tournament's draft costs no read for the line.
  it("an individual Tournament's Pools draft reads the Tournaments once, and no team", async () => {
    const supabase = seeded();

    const draft = await service().getDraft(EVENT, 'd-solo', 'user-1');

    expect(draft).not.toHaveProperty('teamsBreakingRules');
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([NAME_READ]);
    expect(queriedTables(supabase.from)).not.toContain('teams');
  });

  it('carry the line on the one draft a screen opens', async () => {
    seeded();

    const draft = await service().getDraft(EVENT, 'd-longsword', 'user-1');

    expect(draft).toHaveProperty('teamsBreakingRules', ['Lyon']);
  });

  // A closed draft is no longer applied: it is not judged, and costs no roster read.
  it.each(['applied', 'rejected'])(
    'a draft %s carries no line, and reads no team',
    async (status) => {
      const closed = { ...poolsDraft('d-closed', TEAM_LONGSWORD, '2026-12-09T10:03:00Z'), status };
      const supabase = seeded({ drafts: [closed] });

      const draft = await service().getDraft(EVENT, 'd-closed', 'user-1');

      expect(draft).not.toHaveProperty('teamsBreakingRules');
      expect(queriedTables(supabase.from)).not.toContain('teams');
    },
  );

  // Call 44: absent, never `[]` ("every team meets"), for a team Tournament with no rule.
  it('of a team Tournament with no rule carry no line, and read no team', async () => {
    const supabase = seeded({
      drafts: [poolsDraft('d-sabre', TEAM_SABRE, '2026-12-09T10:03:00Z')],
      tournaments: [tournament(TEAM_SABRE, 'Team Sabre', 'team', [])],
    });

    const draft = await service().getDraft(EVENT, 'd-sabre', 'user-1');

    expect(draft).not.toHaveProperty('teamsBreakingRules');
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([NAME_READ]);
    expect(queriedTables(supabase.from)).not.toContain('teams');
  });
});
