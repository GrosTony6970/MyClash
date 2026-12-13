import { beforeEach, describe, expect, it, vi } from 'vitest';
import { restampUnstartedMatches } from '../phases/match-ruleset';
import type * as MatchRuleset from '../phases/match-ruleset';
import { PenaltiesService } from './penalties.service';
import { freezePenaltyRulesetVersion } from './penalty-version.util';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { CARD_RULES_LOCKED } from '../events/tournament-clock';

// The restamp of the bouts not yet started has its own tests
// (`match-ruleset.restamp.test.ts`). Here: which door calls it, and for whom.
vi.mock('../phases/match-ruleset', async (original) => ({
  ...(await original<typeof MatchRuleset>()),
  restampUnstartedMatches: vi.fn(() => Promise.resolve()),
}));
/** The Tournaments whose bouts not yet started were stamped again, in order. */
const restamped = () => vi.mocked(restampUnstartedMatches).mock.calls.map((call) => call[1]);

beforeEach(() => {
  vi.mocked(restampUnstartedMatches).mockReset().mockResolvedValue(undefined);
});

// Thenable harness: bare `.select().eq()` / `.in().neq()` resolve via `then`
// (per-table `select` → data, `count` → count); `.single()`/`.maybeSingle()`
// resolve their own promises. Records inserts + updates.
type TableState = Record<
  string,
  { maybeSingle?: unknown; select?: unknown[]; count?: number; error?: { message: string } }
>;

function fakeSupabase(state: TableState) {
  const inserted: Record<string, unknown[]> = {};
  const updated: Record<string, unknown[]> = {};
  function chain(table: string) {
    const t = state[table] ?? {};
    const api: Record<string, unknown> = {
      select: vi.fn(() => api),
      eq: vi.fn(() => api),
      in: vi.fn(() => api),
      is: vi.fn(() => api),
      neq: vi.fn(() => api),
      // The rules lock's read of the fought bouts (`tournamentClockOf`): the table's rows.
      limit: vi.fn(() => Promise.resolve({ data: t.select ?? [], error: t.error ?? null })),
      maybeSingle: vi.fn(() => Promise.resolve({ data: t.maybeSingle ?? null, error: null })),
      single: vi.fn(() => Promise.resolve({ data: t.maybeSingle ?? null, error: null })),
      insert: vi.fn((row: unknown) => {
        inserted[table] = [...(inserted[table] ?? []), row];
        return api;
      }),
      update: vi.fn((row: unknown) => {
        updated[table] = [...(updated[table] ?? []), row];
        return api;
      }),
      then: (resolve: (v: unknown) => void) =>
        resolve({ data: t.select ?? [], count: t.count ?? 0, error: t.error ?? null }),
    };
    return api;
  }
  return { inserted, updated, service: { from: vi.fn((table: string) => chain(table)) } };
}

const ENTRIES = [
  {
    group_number: 1,
    ref_number: 'R1',
    short_name: 'a',
    description: 'd',
    sanctions: ['red'],
    sort_order: 1,
  },
  {
    group_number: 2,
    ref_number: 'R2',
    short_name: 'b',
    description: 'e',
    sanctions: ['yellow', 'black'],
    sort_order: 2,
  },
];

function penaltyRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'pr-1',
    built_in: false,
    // The pinning Event's own organisation: a pin takes no other's private ruleset.
    owner_organization_id: 'org-1',
    version: '1.0.0',
    name: 'Penalties',
    description: null,
    accumulation_scope: 'match',
    yellow_card_points: 0,
    red_card_points: -1,
    black_card_points: 0,
    first_black_card_forfeit: 'match',
    second_black_card_forfeit: 'tournament',
    penalty_ruleset_entries: ENTRIES,
    ...overrides,
  };
}

describe('freezePenaltyRulesetVersion', () => {
  it('snapshots the current version with is_frozen=true', async () => {
    const supabase = fakeSupabase({ penalty_rulesets: { maybeSingle: penaltyRow() } });
    await freezePenaltyRulesetVersion(supabase as never, 'pr-1', 'user-1');
    const snap = supabase.inserted.penalty_ruleset_versions?.[0] as Record<string, unknown>;
    expect(snap).toMatchObject({
      penalty_ruleset_id: 'pr-1',
      version: '1.0.0',
      is_frozen: true,
      published_by_user_id: 'user-1',
    });
    expect(snap.entries).toHaveLength(2);
  });

  it('is a no-op for the built-in ruleset', async () => {
    const supabase = fakeSupabase({
      penalty_rulesets: { maybeSingle: penaltyRow({ built_in: true }) },
    });
    await freezePenaltyRulesetVersion(supabase as never, 'pr-1');
    expect(supabase.inserted.penalty_ruleset_versions).toBeUndefined();
  });

  it('is a no-op when the ruleset is missing', async () => {
    const supabase = fakeSupabase({ penalty_rulesets: { maybeSingle: null } });
    await freezePenaltyRulesetVersion(supabase as never, 'pr-x');
    expect(supabase.inserted.penalty_ruleset_versions).toBeUndefined();
  });
});

describe('PenaltiesService.assignTournamentRuleset — re-pin guard + freeze', () => {
  it('blocks changing the penalty ruleset once matches are scored', async () => {
    const supabase = fakeSupabase({
      tournaments: { maybeSingle: { event_id: 'ev-1', penalty_ruleset_id: 'pr-old' } },
      events: { maybeSingle: { organization_id: 'org-1' } },
      // A fought bout of the Tournament's Pool (the clock reads its phases, then their bouts).
      phases: { select: [{ id: 'p-1', type: 'pool' }] },
      matches: { select: [{ id: 'm-1' }] },
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    const assigned = service.assignTournamentRuleset(
      't-1',
      { penaltyRulesetId: 'pr-new' } as never,
      'user-1',
    );
    // The code the Match rules tab words it by, as the settings save's twin lock answers.
    await expect(assigned).rejects.toMatchObject({
      status: 403,
      response: {
        code: 'card_change_locked',
        message:
          'This tournament has started, or its Event is running with bouts made: its card rules are locked.',
      },
    });
    expect(supabase.updated.tournaments).toBeUndefined();
  });

  it('assigns and freezes the newly-pinned ruleset when nothing is scored', async () => {
    const supabase = fakeSupabase({
      tournaments: { maybeSingle: { event_id: 'ev-1', penalty_ruleset_id: null } },
      events: { maybeSingle: { organization_id: 'org-1' } },
      matches: { select: [] },
      penalty_rulesets: { maybeSingle: penaltyRow() },
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await service.assignTournamentRuleset('t-1', { penaltyRulesetId: 'pr-1' } as never, 'user-1');

    expect(supabase.updated.tournaments?.[0]).toMatchObject({
      penalty_ruleset_id: 'pr-1',
      penalty_ruleset_version: '1.0.0',
    });
    expect(supabase.inserted.penalty_ruleset_versions?.[0]).toMatchObject({
      penalty_ruleset_id: 'pr-1',
      is_frozen: true,
    });
  });
});

describe('PenaltiesService.assignEventRuleset — re-pin guard + freeze', () => {
  it('blocks an event-default swap when an inheriting tournament has scored matches', async () => {
    const supabase = fakeSupabase({
      events: { maybeSingle: { organization_id: 'org-1', penalty_ruleset_id: 'pr-old' } },
      // A tournament under the event that inherits the default (penalty_ruleset_id NULL); the
      // clock reads its row, its phases, then their bouts.
      tournaments: {
        select: [{ id: 't-1' }],
        maybeSingle: { id: 't-1', event_id: 'ev-1', status: 'draft' },
      },
      phases: { select: [{ id: 'p-1', type: 'pool' }] },
      // A fought bout of the Tournament.
      matches: { select: [{ id: 'm-1' }] },
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await expect(
      service.assignEventRuleset('ev-1', { penaltyRulesetId: 'pr-new' } as never, 'user-1'),
    ).rejects.toMatchObject({
      status: 403,
      response: {
        code: 'card_change_locked',
        message:
          'A tournament of this Event has started, or the Event is running with its bouts made: the card rules it inherits are locked.',
      },
    });
    expect(CARD_RULES_LOCKED.event).toContain('A tournament of this Event has started');
    expect(supabase.updated.events).toBeUndefined();
  });

  it.each([
    [
      'the Tournaments that inherit it',
      { tournaments: { error: { message: 'connection reset' } } },
    ],
    [
      'their bouts',
      {
        tournaments: {
          select: [{ id: 't-1' }],
          maybeSingle: { id: 't-1', event_id: 'ev-1', status: 'draft' },
        },
        phases: { select: [{ id: 'p-1', type: 'pool' }] },
        matches: { error: { message: 'connection reset' } },
      },
    ],
  ])('refuses an event-default swap when %s cannot be read', async (_what, failing) => {
    const supabase = fakeSupabase({
      events: { maybeSingle: { organization_id: 'org-1', penalty_ruleset_id: 'pr-old' } },
      ...failing,
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await expect(
      service.assignEventRuleset('ev-1', { penaltyRulesetId: 'pr-new' } as never, 'user-1'),
    ).rejects.toThrow('connection reset');
    expect(supabase.updated.events).toBeUndefined();
  });

  it('assigns and freezes the event default when no inheriting tournament is scored', async () => {
    const supabase = fakeSupabase({
      events: { maybeSingle: { organization_id: 'org-1', penalty_ruleset_id: null } },
      tournaments: { select: [] },
      matches: { select: [] },
      penalty_rulesets: { maybeSingle: penaltyRow() },
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      fighterStatusDouble(),
    );

    await service.assignEventRuleset('ev-1', { penaltyRulesetId: 'pr-1' } as never, 'user-1');

    expect(supabase.updated.events?.[0]).toMatchObject({
      penalty_ruleset_id: 'pr-1',
      penalty_ruleset_version: '1.0.0',
    });
    expect(supabase.inserted.penalty_ruleset_versions?.[0]).toMatchObject({
      penalty_ruleset_id: 'pr-1',
      is_frozen: true,
    });
  });
});

describe('PenaltiesService — content-hash restamp on penalty re-pin', () => {
  it('restamps the tournament content hash after assignTournamentRuleset', async () => {
    const supabase = fakeSupabase({
      tournaments: { maybeSingle: { event_id: 'ev-1', penalty_ruleset_id: null } },
      events: { maybeSingle: { organization_id: 'org-1' } },
      matches: { select: [] },
      penalty_rulesets: { maybeSingle: penaltyRow() },
    });
    const stampTournamentContentHash = vi.fn();
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      { stampTournamentContentHash } as never,
      fighterStatusDouble(),
    );

    await service.assignTournamentRuleset('t-1', { penaltyRulesetId: 'pr-1' } as never, 'user-1');
    expect(stampTournamentContentHash).toHaveBeenCalledWith('t-1');
  });

  it('restamps inheriting tournaments after assignEventRuleset', async () => {
    const supabase = fakeSupabase({
      events: { maybeSingle: { organization_id: 'org-1', penalty_ruleset_id: null } },
      tournaments: { select: [] },
      matches: { select: [] },
      penalty_rulesets: { maybeSingle: penaltyRow() },
    });
    const stampEventInheritingTournaments = vi.fn(() => Promise.resolve([]));
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      { stampEventInheritingTournaments } as never,
      fighterStatusDouble(),
    );

    await service.assignEventRuleset('ev-1', { penaltyRulesetId: 'pr-1' } as never, 'user-1');
    expect(stampEventInheritingTournaments).toHaveBeenCalledWith('ev-1');
    expect(restamped()).toEqual([]);
  });

  /**
   * An Event's default penalty rules change before its first bout. Each
   * Tournament that takes the default got the new hash; its bouts not yet
   * started kept the hash of the default the Event no longer has.
   */
  it('moves the bouts not yet started of each Tournament that takes the Event default', async () => {
    const supabase = fakeSupabase({
      events: { maybeSingle: { organization_id: 'org-1', penalty_ruleset_id: null } },
      tournaments: { select: [] },
      matches: { select: [] },
      penalty_rulesets: { maybeSingle: penaltyRow() },
    });
    const order: string[] = [];
    const stampEventInheritingTournaments = vi.fn(() => {
      order.push('hashes');
      return Promise.resolve(['t-sabre', 't-longsword']);
    });
    vi.mocked(restampUnstartedMatches).mockImplementation((_client, tournamentId) => {
      order.push(tournamentId);
      return Promise.resolve();
    });
    const service = new PenaltiesService(
      supabase as never,
      undefined,
      undefined,
      undefined,
      undefined,
      { stampEventInheritingTournaments } as never,
      fighterStatusDouble(),
    );

    await service.assignEventRuleset('ev-1', { penaltyRulesetId: 'pr-1' } as never, 'user-1');

    // The Tournaments' hashes first: the bouts copy them. No other Tournament.
    expect(order).toEqual(['hashes', 't-sabre', 't-longsword']);
  });
});
