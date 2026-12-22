/**
 * Two runs of auto-assign with nothing changed give the same plan, whatever the order the database
 * answers in: everybody and every unit here is equal to another in all but the id. Nothing of the
 * board is stubbed: its reads answer from seeded tables, which are shuffled, embeds included.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { AssignmentBoardService } from './assignment-board.service';
import { SettingsService } from './settings.service';
import { StaffingService } from './staffing.service';

vi.mock('../schedule/match-lengths', () => ({
  resolveMatchLengths: (_db: unknown, _event: string, bouts: Array<{ id: string }>) =>
    Promise.resolve(new Map(bouts.map((bout) => [bout.id, 5]))),
}));

const AT = '2026-05-21T10:00:00.000Z';
const bout = (id: string, phase: string, over: Record<string, unknown> = {}) => ({
  id,
  phase_id: phase,
  planned_duration_override_minutes: null,
  scheduled_at: AT,
  lice_id: null,
  red_registration_id: null,
  blue_registration_id: null,
  red_team_id: null,
  blue_team_id: null,
  status: 'scheduled',
  swiss_round_id: null,
  bracket_slot_id: null,
  match_number_label: null,
  winner_registration_id: null,
  winner_team_id: null,
  end_reason: null,
  ...over,
});
const two = <T>(make: (n: number) => T): T[] => [1, 2].map(make);
const PEOPLE = Array.from({ length: 14 }, (_, n) => `ref-${String(n).padStart(2, '0')}`);
const ROLES = ['director', 'assessor'];
const PHASES = two((n) => [
  { id: `pools-${n}`, tournament_id: `t-${n}`, type: 'pool', round: 1 },
  { id: `swiss-${n}`, tournament_id: `t-${n}`, type: 'swiss', round: null },
  { id: `tree-${n}`, tournament_id: `t-${n}`, type: 'single_elim', round: null },
]).flat();

const TABLES: Record<string, Array<Record<string, unknown>>> = {
  events: [{ id: 'e', organization_id: 'o', start_date: '2026-05-21', timezone: 'UTC' }],
  pool_assignment_settings: [
    {
      id: 's',
      event_id: 'e',
      tournament_id: null,
      rating_based_ordering: true,
      workload_balance: true,
    },
  ],
  tournaments: two((n) => ({
    id: `t-${n}`,
    event_id: 'e',
    name: 'T',
    weapon: null,
    sort_order: 0,
  })),
  phases: PHASES,
  pools: two((n) =>
    two((p) => ({
      id: `pool-${n}${p}`,
      phase_id: `pools-${n}`,
      name: 'A',
      tier: null,
      sort_order: 0,
      pool_members: [],
      matches: two((m) => bout(`p-${n}${p}${m}`, `pools-${n}`)),
    })),
  ).flat(),
  swiss_rounds: two((n) => ({ id: `round-${n}`, phase_id: `swiss-${n}`, round_number: 1 })),
  matches: two((n) => [
    ...two((m) => bout(`s-${n}${m}`, `swiss-${n}`, { swiss_round_id: `round-${n}` })),
    ...two((m) => bout(`b-${n}${m}`, `tree-${n}`)),
  ]).flat(),
  bracket_slots: [],
  event_referees: PEOPLE.map((id) => ({ event_id: 'e', person_id: id, created_at: AT })),
  // Everybody holds both roles, rated the same.
  referee_qualifications: PEOPLE.flatMap((id) =>
    ROLES.map((role) => ({ event_id: 'e', person_id: id, role, rating: 3, active: true })),
  ),
  global_persons: PEOPLE.map((id) => ({ id, given_name: id, family_name: '', club_id: null })),
  // One place that accepts both roles, and one for either of them.
  tournament_slot_config: two((n) =>
    ['pool', 'swiss', 'bracket', 'finals'].map((phase_type) => ({
      id: `slot-${n}-${phase_type}`,
      tournament_id: `t-${n}`,
      phase_type,
      slot_index: 1,
      display_name: null,
    })),
  ).flat(),
  tournament_slot_allowed_skills: two((n) =>
    ['pool', 'swiss', 'bracket', 'finals'].flatMap((phase_type) =>
      ROLES.map((skill_id) => ({
        slot_config_id: `slot-${n}-${phase_type}`,
        skill_id,
        referee_skills: { sort_order: 0 },
      })),
    ),
  ).flat(),
  referee_assignments: [
    // Two people on one bout each of Pool 11, by hand: the place shows them in one order.
    { id: 'd-1', event_id: 'e', scope_type: 'match', person_id: 'ref-01', match_id: 'p-111' },
    { id: 'd-2', event_id: 'e', scope_type: 'match', person_id: 'ref-02', match_id: 'p-112' },
  ].map((row) => ({
    pool_id: null,
    role: 'assessor',
    status: 'assigned',
    auto_assigned: false,
    conflicts_jsonb: [],
    ...row,
  })),
  registrations: [],
  clubs: [],
  workshops: [],
  event_programme_blocks: [],
  event_referee_tournaments: [],
  event_referee_days: [],
};

/** A seeded shuffle, so a red run can be read again. */
function shuffled<T>(rows: readonly T[], seed: number): T[] {
  let state = seed;
  const next = () => (state = (state * 1103515245 + 12345) % 2147483648) / 2147483648;
  return rows
    .map((row) => [next(), row] as const)
    .sort(([a], [b]) => a - b)
    .map(([, row]) => row);
}
const deep = (row: Record<string, unknown>, seed: number) =>
  Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      Array.isArray(value) ? shuffled(value, seed) : value,
    ]),
  );

async function planWith(seed: number) {
  const db = mockSupabase(
    Object.fromEntries(
      Object.entries(TABLES).map(([table, rows], n) => [
        table,
        { rows: shuffled(rows, seed + n).map((row) => deep(row, seed)) },
      ]),
    ),
  );
  const service = new AssignmentBoardService(
    db as never,
    new SettingsService(db as never),
    new StaffingService(db as never, {} as never),
  );
  const { assignments, missing } = await service.preview('e');
  const board = await service.getBoard('e');
  return {
    planKey: (await service.checkAutoAssign('e')).planKey,
    takes: assignments.map((a) => [a.poolId, a.slotIndex, a.role, a.personId]),
    missing: missing.map((m) => [m.poolId, m.role, m.rejectionReasons]),
    places: board.pools.map((unit) => [
      unit.id,
      unit.matches.map((m) => m.id),
      unit.roleSlots.map((slot) => [slot.allowedSkillIds, slot.assignment?.id, slot.holders]),
    ]),
  };
}

// One test per shuffle: 25 plans in one test ran past the time a test gets on a loaded runner.
const SEEDS = Array.from({ length: 24 }, (_, n) => n + 2);

describe('auto-assign, two runs with nothing changed', () => {
  let first: Awaited<ReturnType<typeof planWith>>;
  beforeAll(async () => {
    first = await planWith(1);
  });

  it('plans units of all three kinds', () => {
    // Everything is here: two Tournaments, their Pools, their Swiss rounds and their brackets.
    expect(new Set(first.takes.map(([unit]) => String(unit).split('-')[0]))).toEqual(
      new Set(['pool', 'swiss', 'match']),
    );
  });

  it.each(SEEDS)(
    'gives the same plan whatever the order the database answers in (shuffle %i)',
    async (seed) => {
      expect(await planWith(seed)).toEqual(first);
    },
  );
});
