/**
 * The rates and the tiers of a pay plan: how a save replaces them, and what a total earns.
 */
import { BadRequestException } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { databaseFailed } from '../../common/database-failed';

type PlanTable = 'referee_compensation_role_rates' | 'referee_compensation_tiers';
/** The unique key of each table. */
const KEY_OF: Record<PlanTable, string> = {
  referee_compensation_role_rates: 'plan_id,referee_role,compensation_phase',
  referee_compensation_tiers: 'plan_id,min_tokens',
};

/**
 * The plan's rows are `rows` and no other. Written first, and only then the others deleted: a refused
 * write leaves the plan as it was. Deleted first, a refusal left a plan with no tier, and every
 * referee of every Event that uses it was owed 0.
 */
export async function replacePlanRows(
  db: SupabaseClient,
  table: PlanTable,
  planId: string,
  rows: ReadonlyArray<Record<string, unknown>>,
): Promise<void> {
  let kept: string[] = [];
  if (rows.length > 0) {
    const { data, error } = await db
      .from(table)
      .upsert(
        rows.map((row) => ({ plan_id: planId, ...row })),
        { onConflict: KEY_OF[table] },
      )
      .select('id');
    if (error) throw databaseFailed(`the write of ${table}`, error);
    kept = ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  }
  const others = db.from(table).delete().eq('plan_id', planId);
  const { error } = await (kept.length > 0
    ? others.not('id', 'in', `(${kept.join(',')})`)
    : others);
  if (error) throw databaseFailed(`the delete of ${table}`, error);
}

export interface PayTier {
  minTokens: number;
  maxTokens?: number | null | undefined;
  amount: number;
}

/** Two tiers from one number of points: which amount is owed cannot be said. The database keeps cents. */
export function assertTiersApart(tiers: readonly PayTier[]): void {
  const seen = new Set<number>();
  for (const { minTokens } of tiers) {
    const cents = Math.round(minTokens * 100);
    if (seen.has(cents)) {
      throw new BadRequestException({
        code: 'tier_minimum_twice',
        message: `Two tiers start at ${minTokens} points.`,
      });
    }
    seen.add(cents);
  }
}

/**
 * What a total earns: the amount of the highest tier it reaches. A total between two tiers (19.5, with
 * "10 to 19" and "20 and more") earns the lower one, and one above the last maximum earns the last one;
 * both earned nothing. Under every minimum: 0.
 */
export function amountOf(totalTokens: number, tiers: readonly PayTier[]): number {
  const reached = tiers.filter((tier) => totalTokens >= tier.minTokens);
  if (reached.length === 0) return 0;
  return reached.reduce((best, tier) => (tier.minTokens > best.minTokens ? tier : best)).amount;
}
