/**
 * The Event's readers of the Pools, with two pool rounds (0313). The story: the Lyon Open's
 * "Longsword" ran round 1 in Pools 1 and 2; round 2 is Pool 3. Each reader names every round:
 * before, the overview kept the last Pool phase it met, and the public page the first one.
 *
 * These run the real EventsService over seeded tables.
 */
import 'reflect-metadata';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

vi.mock('./workshop-totals', () => ({
  readWorkshopTotals: vi.fn(() => Promise.resolve(null)),
}));

const EVENT = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const T = 'id-longsword';

const phase = (id: string, round: number) => ({
  id,
  tournament_id: T,
  type: 'pool',
  round,
  drawn_at: round === 1 ? null : '2026-12-15T13:00:00Z',
  config_json: {},
});
const pool = (
  id: string,
  phaseId: string,
  sort: number,
  tier: 'upper' | 'lower' | null = null,
) => ({
  id,
  phase_id: phaseId,
  name: `Pool ${sort + 1}`,
  sort_order: sort,
  tier,
  pool_members: [],
});

let db: ReturnType<typeof mockSupabase>;
let events: EventsService;
let controller: EventsController;

beforeEach(() => {
  db = mockSupabase({
    events: {
      rows: [
        {
          id: EVENT,
          slug: 'open',
          name: 'Lyon Open',
          status: 'published',
          organization_id: 'org-a',
          event_kind: 'standard',
          timezone: 'Europe/Paris',
        },
      ],
    },
    tournaments: {
      rows: [
        {
          id: T,
          event_id: EVENT,
          slug: 'longsword',
          name: 'Longsword',
          entrant_kind: 'individual',
          status: 'running',
          weapon: 'longsword',
          ruleset_code: 'TF_v1',
          ruleset_version: '1',
          logo_url: null,
          color: null,
          scoring_config_json: null,
          max_participants: null,
          max_waitlist: null,
          team_rules: [],
          sort_order: 1,
        },
      ],
    },
    custom_rulesets: { rows: [] },
    tournament_ruleset_repins: { rows: [] },
    registrations: { rows: [] },
    teams: { rows: [] },
    persons: { rows: [] },
    referee_qualifications: { rows: [] },
    referee_assignments: { rows: [] },
    lices: { rows: [] },
    phases: { rows: [phase('round-2', 2), phase('round-1', 1)] },
    pools: {
      rows: [
        pool('pool-3', 'round-2', 2, 'lower'),
        pool('pool-1', 'round-1', 0),
        pool('pool-2', 'round-1', 1),
      ],
    },
    matches: { rows: [] },
  });
  const orgs = new OrganizationsService(db as never);
  events = new EventsService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
    createRulesetRegistry(),
    undefined,
    {} as never,
  );
  controller = new EventsController(
    new EventsService(db as never, orgs, {} as never, { has: () => false } as never),
    db as never,
    {} as never,
    {} as never,
    orgs,
    {} as never,
  );
});

const ANON = {
  headers: {},
  cookies: {},
  identity: { kind: 'anonymous' },
  staffSession: null,
} as never;

describe('two pool rounds', () => {
  it("the Event overview counts every round's Pools", async () => {
    const stats = await events.getEventDashboardStats(EVENT, 'u1');
    expect(stats.tournaments).toMatchObject([{ id: T, poolCount: 3 }]);
  });

  it('the public Pool list holds every round, each Pool under its round', async () => {
    const answer = await controller.getPublicTournamentStandings('open', 'longsword', ANON);
    expect(
      answer.pools.map((p) => [(p as { name: string }).name, (p as { round: number }).round]),
    ).toEqual([
      ['Pool 1', 1],
      ['Pool 2', 1],
      ['Pool 3', 2],
    ]);
    expect(selectsFor(db.from, 'pools')[0]).toContain('phase_id');
  });

  // S2 part 3, Task 14: Pool 3 is round 2's Lower Pool.
  it('both public Pool lists name each Pool its level, read from the Pool', async () => {
    const standings = await controller.getPublicTournamentStandings('open', 'longsword', ANON);
    const bouts = await controller.getPublicTournamentPoolsWithMatches('open', 'longsword', ANON);
    expect(standings.pools.map((p) => (p as { tier: string | null }).tier)).toEqual([
      null,
      null,
      'lower',
    ]);
    expect(bouts.pools.map((p) => p.tier)).toEqual([null, null, 'lower']);
    const selects = selectsFor(db.from, 'pools').filter((s) => s.includes('name'));
    expect(selects).toHaveLength(2);
    for (const select of selects) expect(select).toMatch(/^id, (phase_id, )?name, tier, /);
  });

  it("the public Pool bouts list holds every round's Pools, each with its round", async () => {
    const answer = await controller.getPublicTournamentPoolsWithMatches('open', 'longsword', ANON);
    expect(answer.pools.map((p) => [p.poolName, p.round])).toEqual([
      ['Pool 1', 1],
      ['Pool 2', 1],
      ['Pool 3', 2],
    ]);
  });
});
