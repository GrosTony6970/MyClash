/**
 * `generate_pools` (migrations 0348, 0352) for a test over `mockSupabase`: what it was sent, and the rows it
 * writes, made from `p_pools` as the function makes them. That the function does write them, all or
 * none, is proved on a real database (`scripts/lib/generate-pools-probe.mjs`).
 *
 * Spread `answers` into the double's functions, beside the rules stamp:
 * `mockSupabase(tables, { ...stamp, ...generated.answers })`. Test-only, like `supabase-chain.ts`.
 */
import type { ChainResult, RpcAnswer, SupabaseRow } from './supabase-chain';

type Kind = 'individual' | 'team';

/** What the API sends. A double of the call, so the shape is written again here on purpose. */
export interface GeneratePoolsArgs {
  p_tournament: string;
  p_replaces: string | null;
  p_discard: number;
  p_match_rules: string;
  p_lice: string | null;
  p_config: Record<string, unknown>;
  p_pools: Array<{
    name: string;
    sortOrder: number;
    members: string[];
    bouts: Array<{ label: string; red: string; blue: string }>;
  }>;
  p_phase: string;
  p_actor: string | null;
}

/**
 * The rows one call writes, by table: the phase under the id it was sent. The database makes the other ids:
 * `pool-new-1` is Pool 1's.
 */
export interface GeneratedRows {
  phases: SupabaseRow[];
  pools: SupabaseRow[];
  pool_members: SupabaseRow[];
  matches: SupabaseRow[];
}

function rowsOf(args: GeneratePoolsArgs, kind: Kind): GeneratedRows {
  const [member, red, blue] =
    kind === 'team'
      ? ['team_id', 'red_team_id', 'blue_team_id']
      : ['registration_id', 'red_registration_id', 'blue_registration_id'];
  const poolIdOf = (i: number) => `pool-new-${i + 1}`;
  return {
    phases: [
      {
        id: args.p_phase,
        tournament_id: args.p_tournament,
        type: 'pool',
        sort_order: 1,
        status: 'pending',
        config_json: args.p_config,
      },
    ],
    pools: args.p_pools.map((pool, i) => ({
      id: poolIdOf(i),
      phase_id: args.p_phase,
      name: pool.name,
      sort_order: pool.sortOrder,
    })),
    pool_members: args.p_pools.flatMap((pool, i) =>
      pool.members.map((id, seat) => ({ pool_id: poolIdOf(i), [member]: id, seed: seat + 1 })),
    ),
    matches: args.p_pools.flatMap((pool, i) =>
      pool.bouts.map((bout) => ({
        phase_id: args.p_phase,
        pool_id: poolIdOf(i),
        lice_id: args.p_lice,
        match_rules_id: args.p_match_rules,
        match_number_label: bout.label,
        status: 'scheduled',
        red_score: 0,
        blue_score: 0,
        [red]: bout.red,
        [blue]: bout.blue,
      })),
    ),
  };
}

export interface GeneratePoolsDouble {
  answers: { generate_pools: RpcAnswer };
  /** Every call, its arguments whole. */
  calls: GeneratePoolsArgs[];
  /** The rows the calls answered `done` wrote. */
  written: GeneratedRows;
}

/** `refusals`: what the first calls answer in place of `done`, in order; each writes nothing here. */
export function generatePoolsDouble(
  kind: Kind = 'individual',
  ...refusals: ChainResult[]
): GeneratePoolsDouble {
  const calls: GeneratePoolsArgs[] = [];
  const written: GeneratedRows = { phases: [], pools: [], pool_members: [], matches: [] };
  const answer: RpcAnswer = (sent) => {
    const args = sent as unknown as GeneratePoolsArgs;
    calls.push(args);
    const refusal = refusals[calls.length - 1];
    if (refusal) return refusal;
    const rows = rowsOf(args, kind);
    for (const table of ['phases', 'pools', 'pool_members', 'matches'] as const) {
      written[table].push(...rows[table]);
    }
    const pools = rows.pools.map((pool, i) => ({
      id: pool['id'],
      name: pool['name'],
      matchCount: args.p_pools[i]!.bouts.length,
    }));
    return { data: { answer: 'done', pools }, error: null };
  };
  return { answers: { generate_pools: answer }, calls, written };
}
