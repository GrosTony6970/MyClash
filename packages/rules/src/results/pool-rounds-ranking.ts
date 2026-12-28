/**
 * One ranking over the pool rounds (S2 part 2; spec "Ranking", decisions 12, 25, 38, 40): who goes
 * on, the seeds, the final places and the League points read this ONE order, made from each round's
 * overall table and the ranking card. It orders standings; it stores no score (hard rule 1).
 *
 * - `last-round`: the last round by its table, then those cut before, by their round's table.
 *   Level on the chain: her rank in the round before, then the one before that.
 * - `stage-first`: the same groups, each by the average of each column over her rounds. Level: her
 *   rank in her last round, then the rounds before. `score-first`: the averages, all together.
 * Then the alphabet, never in silence: `levelWithAbove` says so. Three whom these steps leave in a
 * circle, one of them having missed a round, are level too (`levelGroups`).
 *
 * With levels (S2 part 3, decisions 27, 57) the stage is the round reached, then the level: Upper
 * above Lower above none, whatever the card; with them, "score first" is "stage first".
 *
 * Rounds fought alike give the number of one round back; any other average is rounded to 4
 * decimals, so float noise never parts two Fighters. "Her rank in a round" is SHARED by those level
 * on the whole chain (`decidingTiebreak` null): `applyRanking` parted them by their names.
 */
import type { PoolTier, RankingCard } from '../pool-rounds';
import type { RankingRule } from '../ranking';
import { byCodepoint } from './by-codepoint';
import type { DecidingTiebreak, StandingsRow } from './standings';

/** One round's overall table, as `applyRanking` ranked it; its rows may carry more fields. */
export interface RoundTable<R extends StandingsRow = StandingsRow> {
  round: number;
  rows: readonly R[];
  /**
   * A bout of the round is running, paused or completed. Until then the round counts in no
   * average (the operator, 2026-12-15): drawn and not fought, it would halve every Fighter's figures.
   */
  started: boolean;
  /** A round with levels: each Fighter's tier (S2 part 3). */
  tierOf?: ReadonlyMap<string, PoolTier>;
}

/** A row of the order over the rounds: her last round's row, with its stats over the card. */
export type AcrossRow<R extends StandingsRow = StandingsRow> = R & {
  /** The last round she is in. */
  lastRound: number;
  /** Level with the row above on everything that counts: only the alphabet parts them. */
  levelWithAbove: boolean;
  /** Her last round's tier; absent when that round has no levels. */
  tier?: PoolTier;
};

/** Each entrant's rank in `rows`, shared by those level on the whole chain. */
export function sharedRanks(rows: readonly StandingsRow[]): Map<string, number> {
  const ranks = new Map<string, number>();
  rows.forEach((row, i) => {
    const level = i > 0 && row.decidingTiebreak === null;
    ranks.set(row.entrantId, level ? ranks.get(rows[i - 1]!.entrantId)! : i + 1);
  });
  return ranks;
}

interface Entry {
  /** Her row of her last round: her name, club, status and side. */
  row: StandingsRow;
  lastRound: number;
  /** Her last round's tier, or null: that round has no levels, or they are not counted. */
  tier: PoolTier | null;
  /** Her shared rank in each round she fought. */
  ranks: Map<number, number>;
  stats: Record<string, number | string>;
}

/** The average of one column over her rounds; a word, or a column she lacks, is the last one's. */
function meanOf(values: ReadonlyArray<number | string>): number | string {
  const last = values.at(-1)!;
  if (values.some((value) => typeof value !== 'number')) return last;
  const numbers = values as readonly number[];
  if (numbers.every((value) => value === numbers[0])) return numbers[0]!;
  const sum = numbers.reduce((total, value) => total + value, 0);
  return Math.round((sum / numbers.length) * 1e4) / 1e4;
}

function entriesOf(tables: readonly RoundTable[], card: RankingCard, tiers: boolean): Entry[] {
  const byEntrant = new Map<string, Entry & { fought: StandingsRow[] }>();
  for (const table of [...tables].sort((a, b) => a.round - b.round)) {
    const ranks = sharedRanks(table.rows);
    for (const row of table.rows) {
      const entry = byEntrant.get(row.entrantId) ?? {
        ...{ row, lastRound: table.round, tier: null, ranks: new Map<number, number>(), stats: {} },
        fought: [] as StandingsRow[],
      };
      const tier = tiers ? (table.tierOf?.get(row.entrantId) ?? null) : null;
      Object.assign(entry, { row, lastRound: table.round, tier });
      entry.ranks.set(table.round, ranks.get(row.entrantId)!);
      if (table.started) entry.fought.push(row);
      byEntrant.set(row.entrantId, entry);
    }
  }
  return [...byEntrant.values()].map(({ fought: started, ...entry }) => {
    if (card === 'last-round') return { ...entry, stats: entry.row.stats };
    // No round of hers started yet (round 1 drawn, nothing fought): her own row, all zeros.
    const fought = started.length > 0 ? started : [entry.row];
    const keys = new Set(fought.flatMap((row) => Object.keys(row.stats)));
    const stats = Object.fromEntries(
      [...keys].map((key) => [
        key,
        meanOf(fought.filter((row) => key in row.stats).map((row) => row.stats[key]!)),
      ]),
    );
    return { ...entry, stats };
  });
}

type Step = (a: Entry, b: Entry) => number;

const TIER_HEIGHT = { upper: 2, lower: 1 } as const;
const heightOf = (entry: Entry) => (entry.tier === null ? 0 : TIER_HEIGHT[entry.tier]);

/** Going further first: the round reached, then, in a round with levels, Upper above Lower. */
const byStage: Step = (a, b) => b.lastRound - a.lastRound || heightOf(b) - heightOf(a);

const byChain =
  (chain: readonly RankingRule[]): Step =>
  (a, b) => {
    for (const rule of chain) {
      const av = Number(a.stats[rule.key] ?? 0);
      const bv = Number(b.stats[rule.key] ?? 0);
      if (av !== bv) return rule.direction === 'desc' ? bv - av : av - bv;
    }
    return 0;
  };

/** Her shared ranks, from the round `from` names down to round 1, where both fought. */
const byRanks =
  (from: (entry: Entry) => number): Step =>
  (a, b) => {
    for (let round = Math.max(from(a), from(b)); round >= 1; round -= 1) {
      const [ra, rb] = [a.ranks.get(round), b.ranks.get(round)];
      if (ra !== undefined && rb !== undefined && ra !== rb) return ra - rb;
    }
    return 0;
  };

function stepsOf(card: RankingCard, chain: readonly RankingRule[]): Step[] {
  if (card === 'last-round') return [byStage, byChain(chain), byRanks((e) => e.lastRound - 1)];
  const level = byRanks((e) => e.lastRound);
  return card === 'stage-first' ? [byStage, byChain(chain), level] : [byChain(chain), level];
}

/**
 * `entries` best first, those level together in one group, which keeps the order they were given in.
 *
 * A Fighter who missed a round is compared over the rounds both fought, so three can run in a circle:
 * Zoe before Ann by round 1, and Mia, who was not in it, level with each. No order of the three is
 * right, and a plain sort gave one that hung on their names. They are one level group, so the
 * organiser is asked who comes first (rulings 1868, 1871).
 *
 * `net`: how many come before her, less how many come after. The first k all come before the others
 * exactly when their nets add up to -k(n - k): what happens inside the k cancels out.
 */
function levelGroups(entries: readonly Entry[], counts: Step): Entry[][] {
  const net = entries.map((me) =>
    entries.reduce((sum, other) => sum + Math.sign(counts(me, other)), 0),
  );
  const best = entries.map((_, i) => i).sort((a, b) => net[a]! - net[b]!);
  const groups: Entry[][] = [];
  let [from, sum] = [0, 0];
  best.forEach((at, i) => {
    sum += net[at]!;
    const k = i + 1;
    if (sum !== k * (k - entries.length)) return;
    const group = best.slice(from, k).sort((a, b) => a - b);
    groups.push(group.map((index) => entries[index]!));
    from = k;
  });
  return groups;
}

function decidingBetween(
  above: Entry,
  me: Entry,
  chain: readonly RankingRule[],
): DecidingTiebreak | null {
  for (const rule of chain) {
    const [theirs, mine] = [Number(above.stats[rule.key] ?? 0), Number(me.stats[rule.key] ?? 0)];
    if (mine !== theirs) return { key: rule.key, direction: rule.direction, mine, theirs };
  }
  return null;
}

/** A Pool's row, in the order `rankWithinPools` gives. */
export type PoolPlaceOf<R extends StandingsRow = StandingsRow> = R & { levelWithAbove: boolean };

/**
 * Each Pool's table of a round, as "By Pool place" reads it (spec "Who goes on"): the chain on the
 * round's own stats, two level Fighters parted by their shared rank of the round before, then the
 * one before that (`earlier`: those rounds' overall tables). Level there too: the alphabet orders
 * them, and `levelWithAbove` says so. `applyRanking` alone parted them by their names already.
 * Each Pool keeps its other fields.
 */
export function rankWithinPools<P extends { poolId: string; rows: readonly StandingsRow[] }>(
  byPool: readonly P[],
  earlier: readonly RoundTable[],
  chain: readonly RankingRule[],
): Array<Omit<P, 'rows'> & { rows: Array<PoolPlaceOf<P['rows'][number]>> }> {
  type R = P['rows'][number];
  const ranks = new Map(earlier.map((table) => [table.round, sharedRanks(table.rows)]));
  const asEntry = (row: R): Entry => ({
    row,
    lastRound: 0,
    tier: null,
    stats: row.stats,
    ranks: new Map(
      [...ranks].flatMap(([round, of]) => {
        const rank = of.get(row.entrantId);
        return rank === undefined ? [] : [[round, rank] as const];
      }),
    ),
  });
  const lastEarlier = Math.max(0, ...earlier.map((table) => table.round));
  const steps = [byChain(chain), byRanks(() => lastEarlier)];
  const counts = (a: Entry, b: Entry) => steps.reduce((found, step) => found || step(a, b), 0);
  return byPool.map((pool) => {
    // Those level keep the table's order, the alphabet.
    const groups = levelGroups(pool.rows.map(asEntry), counts);
    return {
      ...pool,
      rows: groups.flatMap((group) =>
        group.map((entry, i) => ({ ...(entry.row as R), levelWithAbove: i > 0 })),
      ),
    };
  });
}

/**
 * The Fighters of `tables`, best first, by the Tournament's card; `only` keeps those of one round. Hand
 * the tables over whole: two Fighters are level in a round by the row right above, and a table with rows
 * taken out made level two who were not.
 */
export function rankAcrossRounds<R extends StandingsRow>(
  tables: ReadonlyArray<RoundTable<R>>,
  card: RankingCard,
  chain: readonly RankingRule[],
  options: { tiers?: boolean; only?: ReadonlySet<string> } = {},
): Array<AcrossRow<R>> {
  const tiers = options.tiers !== false && tables.some((table) => table.tierOf !== undefined);
  // With levels, "score first" is "stage first" (decision 57): Upper above Lower above home.
  const steps = stepsOf(tiers && card === 'score-first' ? 'stage-first' : card, chain);
  const counts = (a: Entry, b: Entry) => steps.reduce((found, step) => found || step(a, b), 0);
  const { only } = options;
  const byName = entriesOf(tables, card, tiers)
    .filter((entry) => !only || only.has(entry.row.entrantId))
    .sort(
      (a, b) =>
        byCodepoint(a.row.displayName, b.row.displayName) ||
        byCodepoint(a.row.entrantId, b.row.entrantId),
    );
  const groups = levelGroups(byName, counts);
  const first = new Set(groups.map((group) => group[0]));
  const sorted = groups.flat();
  return sorted.map((entry, i) => ({
    ...(entry.row as R),
    stats: entry.stats,
    rank: i + 1,
    decidingTiebreak: i === 0 ? null : decidingBetween(sorted[i - 1]!, entry, chain),
    lastRound: entry.lastRound,
    levelWithAbove: !first.has(entry),
    ...(entry.tier === null ? {} : { tier: entry.tier }),
  }));
}
