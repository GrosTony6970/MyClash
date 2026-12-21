import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { mockSupabaseFrom, resetHarness, service } from './organizer-ai-assistant.harness';

/**
 * The assistant's referee drafts carry the rule-8 notice (CLAUDE.md rule 8; ADR-016; slice 1c-2a,
 * call 9). A draft that assigns a referee to a Pool with an unchecked team seat, or to a bout with
 * an unchecked team side, carries `uncheckedFighters`, the flag the referee board uses. "Unchecked"
 * is `uncheckedTeam`, read through the one roster reader. A draft of a team whose seats are all
 * named and linked carries no flag. It refuses nothing.
 *
 * The model writes the ids and the read runs with the service role, so it is scoped to the
 * drafts' Event: a team Pool or bout of another Event finds no row and gives no flag. The seeded
 * rows carry the embedded filter's column under its dotted name, so the `.eq` narrows them.
 *
 * The story: Lyon (1 seat, Anna linked) is checked. Paris (1 seat, nobody named) is not.
 */

const EVENT = 'event-1';
const OTHER_EVENT = 'event-2';
const LYON = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NICE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const PARIS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UNCHECKED_POOL = '11111111-1111-4111-8111-111111111111';
const CHECKED_POOL = '77777777-7777-4777-8777-777777777777';
const SOLO_POOL = '22222222-2222-4222-8222-222222222222';
const UNCHECKED_BOUT = '33333333-3333-4333-8333-333333333333';
const CHECKED_BOUT = '88888888-8888-4888-8888-888888888888';
const SOLO_BOUT = '44444444-4444-4444-8444-444444444444';
const FOREIGN_POOL = '55555555-5555-4555-8555-555555555555';
const FOREIGN_BOUT = '66666666-6666-4666-8666-666666666666';
const KIND_READ = 'phases!inner(tournaments!inner(event_id, entrant_kind))';
const POOL_READ = `id, pool_members(team_id), ${KIND_READ}`;
const BOUT_READ = `id, red_team_id, blue_team_id, ${KIND_READ}`;
const ROSTER_SELECT =
  'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, ' +
  'is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
const EVENT_FILTER = 'phases.tournaments.event_id';
/** The first read of the Pools names them (call U, `readable-draft.test.ts`); the rule-8 read is next. */
const NAMES_POOL_READ = 'id, sort_order, phases(tournaments(name, event_id))';

const inEvent = (kind: unknown, event_id: string) => ({
  phases: { tournaments: { event_id, entrant_kind: kind } },
  [EVENT_FILTER]: event_id,
});
const poolOf = (id: string, kind: unknown, teams: string[], event_id = EVENT) => ({
  id,
  pool_members: teams.map((team_id) => ({ team_id })),
  ...inEvent(kind, event_id),
});
const boutOf = (id: string, kind: unknown, red: string | null, blue: string | null, e = EVENT) => ({
  id,
  red_team_id: red,
  blue_team_id: blue,
  ...inEvent(kind, e),
});

const teamRow = (id: string, named: boolean) => ({
  id,
  tournament_id: 't-1',
  name: id,
  slug: id,
  size: 1,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: named
    ? [
        {
          id: `slot-${id}`,
          position: 1,
          person_id: `p-${id}`,
          is_captain: true,
          retired_at: null,
          persons: { given_name: 'Anna', family_name: 'Martin', global_person_id: `g-${id}` },
        },
      ]
    : [],
});
const TEAMS = [teamRow(LYON, true), teamRow(NICE, true), teamRow(PARIS, false)];

const refereeDraft = (id: string, target: Record<string, unknown>) => ({
  id,
  event_id: EVENT,
  draft_type: 'referee_assignments',
  status: 'ready',
  created_at: '2026-11-25T10:00:00Z',
  proposed_actions_json: [{ kind: 'assign_referee', userId: 'p-1', role: 'referee', ...target }],
  events: { organization_id: 'org-1' },
});

/** Claude's draft of the referees of a Pool (slice S8). */
const crewDraft = (id: string, poolId: string) => ({
  ...refereeDraft(id, {}),
  draft_type: 'pool_crew',
  proposed_actions_json: [{ kind: 'set_pool_crew', poolId }],
});

/** Claude's draft of a plan of auto-assign: the plan says which Pools hold such a team. */
const planDraft = (id: string, ...unchecked: boolean[]) => ({
  ...refereeDraft(id, {}),
  draft_type: 'referee_auto_assign',
  proposed_actions_json: [
    {
      kind: 'auto_assign_referees',
      units: unchecked.map((uncheckedFighters) => ({ uncheckedFighters })),
    },
  ],
});

const DRAFTS = [
  planDraft('d-unchecked-plan', false, true),
  planDraft('d-checked-plan', false, false),
  crewDraft('d-unchecked-crew', UNCHECKED_POOL),
  crewDraft('d-checked-crew', CHECKED_POOL),
  refereeDraft('d-unchecked-pool', { poolId: UNCHECKED_POOL }),
  refereeDraft('d-checked-pool', { poolId: CHECKED_POOL }),
  refereeDraft('d-solo-pool', { poolId: SOLO_POOL }),
  refereeDraft('d-unchecked-bout', { matchId: UNCHECKED_BOUT }),
  refereeDraft('d-checked-bout', { matchId: CHECKED_BOUT }),
  refereeDraft('d-solo-bout', { matchId: SOLO_BOUT }),
  // An id the model made up, of no row id's shape: no read carries it, no notice.
  refereeDraft('d-made-up', { poolId: 'pool-a' }),
  // Another Event's unchecked team Pool and bout: the scoped read finds neither.
  refereeDraft('d-foreign-pool', { poolId: FOREIGN_POOL }),
  refereeDraft('d-foreign-bout', { matchId: FOREIGN_BOUT }),
];

const POOLS = [
  poolOf(UNCHECKED_POOL, 'team', [LYON, PARIS]),
  poolOf(CHECKED_POOL, 'team', [LYON, NICE]),
  poolOf(SOLO_POOL, 'individual', []),
  poolOf(FOREIGN_POOL, 'team', [PARIS], OTHER_EVENT),
];
const MATCHES = [
  boutOf(UNCHECKED_BOUT, 'team', LYON, PARIS),
  boutOf(CHECKED_BOUT, 'team', LYON, NICE),
  boutOf(SOLO_BOUT, 'individual', null, null),
  boutOf(FOREIGN_BOUT, 'team', PARIS, PARIS, OTHER_EVENT),
];

function seeded(pools: unknown[] = POOLS, teams: unknown = { rows: TEAMS }) {
  const supabase = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Spring Open' }] },
    organizer_ai_assistant_drafts: { rows: DRAFTS },
    pools: { rows: pools as never },
    matches: { rows: MATCHES },
    teams: teams as never,
    // What the drafts' actions are named by (call U): no referee is named here.
    event_referees: { rows: [] },
    referee_skills: { rows: [] },
  });
  mockSupabaseFrom.mockImplementation((table: string) => supabase.from(table));
  return supabase;
}

const flagOf = (drafts: Array<Record<string, unknown>>, id: string) =>
  drafts.find((draft) => draft['id'] === id);

describe('the referee drafts of the AI assistant', () => {
  beforeEach(() => resetHarness());

  it('marks a draft of a Pool or a bout that holds an unchecked team, and no other', async () => {
    const supabase = seeded();

    const drafts = (await service().listDrafts(EVENT, 'user-1')) as Array<Record<string, unknown>>;

    expect(flagOf(drafts, 'd-unchecked-pool')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-unchecked-crew')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-checked-crew')).not.toHaveProperty('uncheckedFighters');
    expect(flagOf(drafts, 'd-unchecked-plan')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-checked-plan')).not.toHaveProperty('uncheckedFighters');
    expect(flagOf(drafts, 'd-unchecked-bout')?.['uncheckedFighters']).toBe(true);
    // A team Pool or bout whose teams are all named and linked: no notice.
    for (const id of ['d-checked-pool', 'd-checked-bout', 'd-solo-pool', 'd-solo-bout']) {
      expect(flagOf(drafts, id)).not.toHaveProperty('uncheckedFighters');
    }
    expect(flagOf(drafts, 'd-made-up')).not.toHaveProperty('uncheckedFighters');
    // The kind and the teams are read through the Phase's Tournament, once per table, after the
    // read that names the actions (call U; the bouts' naming select is `readable-draft.test.ts`'s).
    expect(selectsFor(supabase.from, 'pools')).toEqual([NAMES_POOL_READ, POOL_READ]);
    expect(selectsFor(supabase.from, 'matches').slice(1)).toEqual([BOUT_READ]);
    expect(filtersFor(supabase.from, 'pools', 'in').slice(1)).toEqual([
      ['id', [UNCHECKED_POOL, CHECKED_POOL, SOLO_POOL, FOREIGN_POOL]],
    ]);
    expect(filtersFor(supabase.from, 'matches', 'in').slice(1)).toEqual([
      ['id', [UNCHECKED_BOUT, CHECKED_BOUT, SOLO_BOUT, FOREIGN_BOUT]],
    ]);
    // The rosters of the teams the two Pools and the bouts name (the foreign Event's are not read).
    expect(selectsFor(supabase.from, 'teams')).toEqual([ROSTER_SELECT, ROSTER_SELECT]);
    const teamIds = filtersFor(supabase.from, 'teams', 'in')[0]![1] as string[];
    expect([...teamIds].sort()).toEqual([LYON, NICE, PARIS].sort());
  });

  it("gives no flag to a draft that names another Event's team Pool or bout", async () => {
    const supabase = seeded();

    const drafts = (await service().listDrafts(EVENT, 'user-1')) as Array<Record<string, unknown>>;

    expect(flagOf(drafts, 'd-foreign-pool')).not.toHaveProperty('uncheckedFighters');
    expect(flagOf(drafts, 'd-foreign-bout')).not.toHaveProperty('uncheckedFighters');
    expect(filtersFor(supabase.from, 'pools', 'eq')).toEqual([[EVENT_FILTER, EVENT]]);
    expect(filtersFor(supabase.from, 'matches', 'eq')).toEqual([[EVENT_FILTER, EVENT]]);
  });

  it('marks the one draft a screen opens', async () => {
    seeded();

    const draft = await service().getDraft(EVENT, 'd-unchecked-pool', 'user-1');

    expect(draft).toHaveProperty('uncheckedFighters', true);
  });

  it('marks every team draft when the rosters cannot be read: the notice never goes quiet', async () => {
    seeded(POOLS, { data: null, error: { message: 'boom' } });

    const drafts = (await service().listDrafts(EVENT, 'user-1')) as Array<Record<string, unknown>>;

    expect(flagOf(drafts, 'd-checked-pool')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-checked-bout')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-solo-pool')).not.toHaveProperty('uncheckedFighters');
  });

  // Nice was deleted after the drafts were written: the roster read does not return it.
  it('marks a draft of a team the roster read did not return, never as checked', async () => {
    seeded(POOLS, { rows: [teamRow(LYON, true), teamRow(PARIS, false)] });

    const drafts = (await service().listDrafts(EVENT, 'user-1')) as Array<Record<string, unknown>>;

    expect(flagOf(drafts, 'd-checked-pool')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-checked-bout')?.['uncheckedFighters']).toBe(true);
    expect(flagOf(drafts, 'd-solo-pool')).not.toHaveProperty('uncheckedFighters');
  });

  it('refuses to read a Pool whose kind the read left out as an individual one', async () => {
    seeded([poolOf(UNCHECKED_POOL, undefined, [LYON])]);

    await expect(service().listDrafts(EVENT, 'user-1')).rejects.toThrow(
      "The Tournament's kind was not read",
    );
  });
});
