/**
 * Which parts of a tournament's pools and bracket belong to this piste.
 *
 * Structurally typed and React-free on purpose, mirroring web-public's
 * `self-pool-highlight.ts`: the API shapes can move without dragging this with
 * them, and it stays unit-testable under vitest's node environment.
 */
import type { PoolTier } from '@myclash/types/tournament-format';

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** A Pool's name on the pad, with its level in a round with levels (S2 part 3): "Pool 7 · Lower". */
export function poolTitleOf(summary: Pick<LicePoolSummary, 'poolName' | 'tier'>, t: Translate) {
  if (!summary.tier) return summary.poolName;
  const level = t(summary.tier === 'upper' ? 'common.poolTier.upper' : 'common.poolTier.lower');
  return t('common.poolTier.named', { pool: summary.poolName, tier: level });
}

/** One of a pool's default referees, carried through to the header. */
export interface FocusReferee {
  role: string;
  roleLabel: string;
  roleColor: string;
  name: string;
}

/** Minimal shape of a pool row from `pools-with-matches`. */
export interface FocusPool {
  poolId: string;
  poolName: string;
  /** Its pool round (0313); none reads as round 1. */
  round?: number;
  /** Its level in a round with levels (S2 part 3); null or absent otherwise. */
  tier?: PoolTier | null;
  referees?: readonly FocusReferee[];
  liceNames?: readonly string[];
  matches: ReadonlyArray<{ id: string; lice_id: string | null }>;
}

export interface LicePoolSummary {
  poolId: string;
  poolName: string;
  /** Its pool round (S2 part 2). */
  round: number;
  /** Its level in a round with levels (S2 part 3), null in any other. */
  tier: PoolTier | null;
  /** Ids of this pool's matches that run on this lice. */
  onThisLice: string[];
  /** Every match in the pool, wherever it runs. */
  total: number;
  /** Whether the pool touches this lice at all. */
  anyOnThisLice: boolean;
  /** The pool's default crew, for the header. Empty when none is assigned. */
  referees: FocusReferee[];
  /** Every piste the pool's matches run on. */
  liceNames: string[];
}

/**
 * Per-pool counts of "mine vs all".
 *
 * Counts rather than a binary badge because `pools` has NO `lice_id` column —
 * a pool's piste is derived from its matches, and "a pool runs on one lice" is
 * an assumption the schema never enforces. A pool split across two pistes is
 * legal, so the UI reports "4 of 6" instead of claiming the pool.
 *
 * Pools with nothing on this lice are kept: the operator asked to see them all.
 */
export function buildLicePoolSummaries(
  pools: readonly FocusPool[],
  liceId: string,
): LicePoolSummary[] {
  return pools.map((pool) => {
    const onThisLice = pool.matches.filter((m) => m.lice_id === liceId).map((m) => m.id);
    return {
      poolId: pool.poolId,
      poolName: pool.poolName,
      round: pool.round ?? 1,
      tier: pool.tier ?? null,
      onThisLice,
      total: pool.matches.length,
      anyOnThisLice: onThisLice.length > 0,
      referees: [...(pool.referees ?? [])],
      liceNames: [...(pool.liceNames ?? [])],
    };
  });
}

/**
 * This piste's pools first, everything else after, each side keeping the
 * organiser's own `sort_order`.
 *
 * The operator opens this screen to answer "which pool am I running", and on a
 * four-pool tournament theirs was as likely to be last as first. A STABLE
 * partition rather than a sort: reordering the pools they are *not* on would
 * make the section disagree with every other list of pools in the product.
 */
export function orderLicePoolSummaries(summaries: readonly LicePoolSummary[]): LicePoolSummary[] {
  // Each part by pool round (S2 part 2); a stable sort keeps the organiser's order inside a round.
  const byRound = (part: LicePoolSummary[]) => [...part].sort((a, b) => a.round - b.round);
  return [
    ...byRound(summaries.filter((summary) => summary.anyOnThisLice)),
    ...byRound(summaries.filter((summary) => !summary.anyOnThisLice)),
  ];
}

/**
 * The round whose title goes above the summary at `index` of the ordered list: the first of its
 * round in its part (this piste's Pools, then the others), when the list spans several rounds.
 */
export function roundTitleBefore(
  ordered: readonly LicePoolSummary[],
  index: number,
): number | null {
  const several = ordered.some((summary) => summary.round !== ordered[0]?.round);
  const here = ordered[index];
  if (!several || !here) return null;
  const before = ordered[index - 1];
  const starts =
    !before || before.round !== here.round || before.anyOnThisLice !== here.anyOnThisLice;
  return starts ? here.round : null;
}

/** Minimal shape of a bracket slot. */
export interface FocusSlot {
  id: string;
  round: number;
  position: number;
  liceId?: string | null;
  /** The bout's status; `scheduled` for a slot with no bout yet. */
  status: string;
}

export interface LiceBracketFocus {
  highlightedSlotIds: string[];
  /**
   * Slot to scroll into view: this lice's EARLIEST bout that is not over (lowest round, then
   * lowest position) — the operator's next duty; its last one when all are over. A fighter's bracket scrolls to
   * their furthest round; a piste is not a fighter, it works forwards.
   */
  scrollTargetSlotId: string | null;
  count: number;
}

export function buildLiceBracketFocus(
  slots: readonly FocusSlot[],
  liceId: string,
): LiceBracketFocus {
  const mine = slots.filter((slot) => slot.liceId === liceId);
  const inOrder = [...mine].sort((a, b) => a.round - b.round || a.position - b.position);
  const target =
    inOrder.find((slot) => slot.status !== 'completed' && slot.status !== 'voided') ??
    inOrder.at(-1);
  return {
    highlightedSlotIds: mine.map((slot) => slot.id),
    scrollTargetSlotId: target?.id ?? null,
    count: mine.length,
  };
}
