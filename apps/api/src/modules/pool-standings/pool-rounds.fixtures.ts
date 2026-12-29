/**
 * A Tournament of one or two pool rounds, for the standings tests (0313). Round 1 had Anna and Ben
 * in Pool 1, Chloé and Dan in Pool 2; Anna and Chloé won. Round 2 is Pool 3: Chloé beat Anna.
 * With levels (S2 part 3, `tiered`), round 2 is Pool 3 Upper (Chloé beat Anna) and Pool 4 Lower
 * (Dan beat Ben): by its table alone Dan, with one win, would rank above Anna.
 */
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { createRulesetRegistry } from '../rulesets/ruleset-registry';
import { PoolRoundsService } from './pool-rounds.service';
import { PoolStandingsService } from './pool-standings.service';

const registry = createRulesetRegistry();
const resolver = { resolve: async (code: string, version: string) => registry.get(code, version) };

const seat = (id: string): SupabaseRow => ({
  registration_id: id,
  team_id: null,
  registrations: { id, persons: { id: `p-${id}`, given_name: id, family_name: '', clubs: null } },
  teams: null,
});
const pool = (
  id: string,
  phase: string,
  sort: number,
  seats: string[],
  tier: string | null = null,
): SupabaseRow => ({
  id,
  name: `Pool ${sort + 1}`,
  phase_id: phase,
  sort_order: sort,
  tier,
  pool_members: seats.map(seat),
});

/** A seat as the read of levels sees it (`tiersOfRounds`): its Pool's level and round. */
const tierSeat = (id: string, phase: string, tier: string) => ({
  id: `pm-${id}`,
  registration_id: id,
  pools: { tier, phase_id: phase },
  'pools.tier': tier,
  'pools.phase_id': phase,
});
const win = (id: string, phase: string, poolId: string, red: string, blue: string) => ({
  id,
  phase_id: phase,
  pool_id: poolId,
  status: 'completed',
  red_registration_id: red,
  blue_registration_id: blue,
  red_team_id: null,
  blue_team_id: null,
  red_score: 5,
  blue_score: 2,
  winner_registration_id: red,
  winner_team_id: null,
  end_reason: null,
});

/**
 * The tables. Round 2 drawn at `round2DrawnAt`, prepared (null), or not made at all (`'none'`);
 * `open` adds a bout of round 2 not fought yet.
 */
/** Round 2's bout, Chloe v Anna: won by Chloe, or not fought yet (the round not started). */
const round2Bout = (fought: boolean) =>
  fought
    ? win('m3', 'r2', 'pool-3', 'chloe', 'anna')
    : {
        ...win('m3', 'r2', 'pool-3', 'chloe', 'anna'),
        status: 'scheduled',
        winner_registration_id: null,
      };

/** Round 2 with levels: Pool 3 Upper, Pool 4 Lower; its seats as the read of levels sees them. */
const LEVELS = {
  pools: [
    pool('pool-3', 'r2', 2, ['chloe', 'anna'], 'upper'),
    pool('pool-4', 'r2', 3, ['dan', 'ben'], 'lower'),
  ],
  seats: [
    tierSeat('anna', 'r2', 'upper'),
    tierSeat('ben', 'r2', 'lower'),
    tierSeat('chloe', 'r2', 'upper'),
    tierSeat('dan', 'r2', 'lower'),
  ],
  bouts: [win('m5', 'r2', 'pool-4', 'dan', 'ben')],
};

const tournamentRow = (format: unknown, kind: Kind, rules: SupabaseRow) => ({
  id: 't-1',
  ruleset_code: 'TF_v1',
  ruleset_version: '1.0.0',
  ruleset_config: {},
  format_json: format,
  entrant_kind: kind,
  ...rules,
});

type Kind = 'individual' | 'team';

/** The same story with teams (slice 6 part 2): each Fighter's id is a team's, in the team columns. */
const SIDES = [
  ['red_registration_id', 'red_team_id'],
  ['blue_registration_id', 'blue_team_id'],
  ['winner_registration_id', 'winner_team_id'],
] as const;
function asTeams(table: string, row: SupabaseRow): SupabaseRow {
  if (table === 'matches') {
    const bout = { ...row };
    for (const [reg, team] of SIDES) {
      bout[team] = row[reg] ?? null;
      bout[reg] = null;
    }
    return bout;
  }
  if (table === 'pool_members')
    return { ...row, registration_id: null, team_id: row['registration_id'] };
  if (table !== 'pools') return row;
  const members = row['pool_members'] as SupabaseRow[];
  return {
    ...row,
    pool_members: members.map((member) => {
      const id = member['registration_id'] as string;
      const team = { id, name: id, color: null, logo_url: null, out_status: null };
      return { registration_id: null, team_id: id, registrations: null, teams: team };
    }),
  };
}

function seeded(
  round2DrawnAt: string | null | 'none',
  format: unknown = null,
  open = false,
  fought2 = true,
  tiered = false,
  kind: Kind = 'individual',
  picks: SupabaseRow[] = [],
  rules: SupabaseRow = {},
) {
  const two = round2DrawnAt !== 'none';
  const round2Pools = tiered ? LEVELS.pools : [pool('pool-3', 'r2', 2, ['chloe', 'anna'])];
  const rows = (table: string, list: SupabaseRow[]) =>
    kind === 'team' ? list.map((row) => asTeams(table, row)) : list;
  return mockSupabase({
    level_picks: { rows: picks },
    tournaments: { rows: [tournamentRow(format, kind, rules)] },
    phases: {
      rows: [
        ...(two
          ? [{ id: 'r2', tournament_id: 't-1', type: 'pool', round: 2, drawn_at: round2DrawnAt }]
          : []),
        { id: 'r1', tournament_id: 't-1', type: 'pool', round: 1, drawn_at: null },
      ],
    },
    pools: {
      rows: rows('pools', [
        pool('pool-1', 'r1', 0, ['anna', 'ben']),
        pool('pool-2', 'r1', 1, ['chloe', 'dan']),
        ...(two ? round2Pools : []),
      ]),
    },
    pool_members: { rows: rows('pool_members', tiered ? LEVELS.seats : []) },
    matches: {
      rows: rows('matches', [
        win('m1', 'r1', 'pool-1', 'anna', 'ben'),
        win('m2', 'r1', 'pool-2', 'chloe', 'dan'),
        ...(two ? [round2Bout(fought2)] : []),
        ...(open ? [{ ...win('m4', 'r2', 'pool-3', 'anna', 'chloe'), status: 'scheduled' }] : []),
        ...(tiered ? LEVELS.bouts : []),
      ]),
    },
    exchanges: { rows: [] },
    match_forfeits: { rows: [] },
  });
}

/** The standings over the tables of `seeded`. */
export function standings(round2DrawnAt: string | null | 'none') {
  return new PoolStandingsService(seeded(round2DrawnAt) as never, resolver as never);
}

/** The ranking over the rounds, with the Tournament's stored `format` and `rules` columns. */
export function roundsWorld(
  round2DrawnAt: string | null | 'none',
  format: unknown,
  open = false,
  fought2 = true,
  tiered = false,
  kind: Kind = 'individual',
  picks: SupabaseRow[] = [],
  rules: SupabaseRow = {},
) {
  const supabase = seeded(round2DrawnAt, format, open, fought2, tiered, kind, picks, rules);
  const service = new PoolStandingsService(supabase as never, resolver as never);
  return {
    supabase,
    rounds: new PoolRoundsService(supabase as never, service, resolver as never),
  };
}
