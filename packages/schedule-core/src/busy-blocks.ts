/**
 * When a person is busy as a Fighter (rulings 1131, 1139): the one owner of the rule the person
 * page has, which the schedule board follows.
 *
 * A Pool, a Swiss phase and a bracket phase are each one block. A person is busy for every block
 * they hold a bout in, for the whole of it: from its first placed bout to the end of its last,
 * whoever fights them (ADR-017's hull; operator, 2026-09-17 and 2026-11-23), and a Pool no earlier
 * than the end of a programme bar it overlaps (operator, 2026-11-27). Once they are out, a bracket
 * ends for them at the end of their last bout there (`eliminationEnd`); a team member is out when
 * her team is, at the end of its last bout there (ruling 1275). A voided bout is no bout: it leaves a block's
 * span, and a person whose only bout in a block is voided is not in that block.
 *
 * The caller resolves each bout's window (its planned length, or the API's next-bout fallback)
 * and its result for the person's side (`outcome`, decided on the server from the stored winner:
 * `boutOutcomes` is on the server-only `@myclash/rules` root; a team member's outcome is her
 * team's). Nothing here guesses a length or compares scores.
 *
 * Pure: `Date.parse` and arithmetic.
 */
import { hullMs, overlapsHalfOpen, type TimeWindowMs } from './match-window';

const VOIDED = 'voided';

/** Statuses of a bout still to be fought (`match_status_check`, 0001). */
const STILL_TO_FIGHT = new Set(['scheduled', 'running', 'paused']);

/** One of a person's own bouts in one bracket phase. */
export interface BracketBout {
  status: string;
  outcome: 'win' | 'loss' | 'draw' | null;
  scheduledAt: string | null;
  /** The bout's planned length; null when the Event's sheet could not be read. */
  durationMinutes: number | null;
  /** Where the bout ends when it has no length (the API's `next-bout-end.ts`). */
  fallbackEndsAt: string | null;
}

/** The planned end of one bout, in ms; null when neither its length nor a fallback is known. */
function boutEndMs(bout: BracketBout): number | null {
  if (bout.scheduledAt === null) return null;
  const startMs = Date.parse(bout.scheduledAt);
  if (!Number.isFinite(startMs)) return null;
  if (bout.durationMinutes !== null) return startMs + bout.durationMinutes * 60_000;
  const fallback = bout.fallbackEndsAt === null ? NaN : Date.parse(bout.fallbackEndsAt);
  return Number.isFinite(fallback) ? fallback : null;
}

/**
 * When a fighter's bracket ends for them (operator, 2026-11-23): they are busy from the bracket's
 * start until they are eliminated, and to its end while they are still in.
 *
 * Out = a completed bout of theirs in the phase was lost, and nothing of theirs is left to fight
 * there. A loser who fights on (the bronze match, the losers' bracket) is written into that next
 * bout the moment the result is saved (`bracket-advance.service.ts`), so a pending bout is the one
 * sign they are still in. A Tournament with automatic advance switched off waits for the organiser:
 * until then, such a loser reads as out. A completed bout with no winner is a draw, not a loss.
 *
 * Takes the fighter's own bouts of ONE bracket phase. Once they are out, returns the latest end of
 * their completed bouts there, as ISO: the bout that put them out is not always the last they
 * fought (a bronze match won after the semi-final lost). Null while they are still in, and null
 * when the end of a completed bout is unknown: the caller then keeps the whole bracket, busy rather
 * than free.
 */
export function eliminationEnd(bouts: readonly BracketBout[]): string | null {
  if (bouts.some((bout) => STILL_TO_FIGHT.has(bout.status))) return null;
  const fought = bouts.filter((bout) => bout.status === 'completed');
  if (!fought.some((bout) => bout.outcome === 'loss')) return null;
  let latest = Number.NEGATIVE_INFINITY;
  for (const bout of fought) {
    const endMs = boutEndMs(bout);
    if (endMs === null) return null;
    latest = Math.max(latest, endMs);
  }
  return new Date(latest).toISOString();
}

/**
 * A Pool span's end, stretched to the end of the latest programme bar it overlaps. Only a bar the
 * span overlaps counts, so a Saturday Pool is not stretched to a Sunday Pool bar. A bout that runs
 * past its bar keeps its own later end.
 */
export function endWithBlock(span: TimeWindowMs, bars: readonly TimeWindowMs[]): number {
  let latest = span.endMs;
  for (const bar of bars) {
    if (overlapsHalfOpen(span, bar) && bar.endMs > latest) latest = bar.endMs;
  }
  return latest;
}

/**
 * The phase a bout belongs to, as a block sees it. This file maps nothing: each caller maps its
 * phase types onto these three, and takes any phase but a Pool or Swiss as a bracket.
 */
export type BlockPhase = 'pool' | 'swiss' | 'bracket';

/**
 * The block a bout belongs to: its Pool by Pool id, or its bracket or Swiss phase by phase id.
 * Undefined when it names neither (a copy cached before the API sent them). The same key names
 * the block's span. For the person page and the board only: rule 8 keeps its own ids.
 */
export function blockKeyOf(bout: {
  poolId?: string | null;
  phaseId?: string | null;
  phase?: BlockPhase | null;
}): string | undefined {
  if (bout.poolId) return `pool-${bout.poolId}`;
  if ((bout.phase === 'bracket' || bout.phase === 'swiss') && bout.phaseId) {
    return `phase-${bout.phaseId}`;
  }
  return undefined;
}

/** Something on a person's day that can clash: a bout, a block's span, a duty, a Workshop. */
export interface ClashItem extends TimeWindowMs {
  /** On a bout: the block it belongs to (`blockKeyOf`). */
  blockOf?: string;
  /** On a block's span: the block it spans. */
  spanOf?: string;
}

/**
 * A block's span never clashes with its own bouts, which it covers by definition. Two bouts of one
 * block still can: a Pool may run on two pistes at once.
 */
export function covers(span: ClashItem, bout: ClashItem): boolean {
  return span.spanOf !== undefined && span.spanOf === bout.blockOf;
}

/** Every pair of items that overlap, half-open, in input order; a span never meets its own bouts. */
export function clashPairs<T extends ClashItem>(items: readonly T[]): Array<[T, T]> {
  const pairs: Array<[T, T]> = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (!a || !b || covers(a, b) || covers(b, a)) continue;
      if (overlapsHalfOpen(a, b)) pairs.push([a, b]);
    }
  }
  return pairs;
}

/** One bout of a block, whoever fights it, with the window its caller resolved. */
export interface SpanBout {
  /** `blockKeyOf` the bout. */
  blockKey: string;
  /** Set on a Pool's bout: the Pool's programme bars stretch its span. */
  poolId: string | null;
  status: string;
  /** Its start; null when it is not placed. */
  startMs: number | null;
  /** Its planned end; null when neither its length nor a next bout is known. */
  endMs: number | null;
}

/** A block's span, in ms; null where nothing is placed or the end cannot be known. */
export interface BlockSpan {
  startMs: number | null;
  endMs: number | null;
}

function spanOf(
  bouts: readonly SpanBout[],
  poolBars: ReadonlyMap<string, readonly TimeWindowMs[]>,
): BlockSpan {
  const starts = bouts.flatMap((bout) => (bout.startMs === null ? [] : [bout.startMs]));
  if (starts.length === 0) return { startMs: null, endMs: null };
  const startMs = Math.min(...starts);
  const windows = bouts.flatMap((bout) =>
    bout.startMs !== null && bout.endMs !== null
      ? [{ startMs: bout.startMs, endMs: bout.endMs }]
      : [],
  );
  // A placed bout whose end is unknown may be the one that runs last: then the span has no end.
  const hull = windows.length === starts.length ? hullMs(windows) : null;
  if (hull === null) return { startMs, endMs: null };
  const poolId = bouts.find((bout) => bout.poolId)?.poolId;
  const bars = poolId ? (poolBars.get(poolId) ?? []) : [];
  return { startMs, endMs: endWithBlock(hull, bars) };
}

/**
 * Each block's span, keyed by `blockKey`: the hull of its placed, non-voided bouts, whoever fights
 * them, a Pool stretched by a bar it overlaps (`poolBars`, keyed by Pool id). A block whose bouts
 * are all voided has no span.
 */
export function blockSpans(
  bouts: readonly SpanBout[],
  poolBars: ReadonlyMap<string, readonly TimeWindowMs[]>,
): Map<string, BlockSpan> {
  const byBlock = new Map<string, SpanBout[]>();
  for (const bout of bouts) {
    if (bout.status === VOIDED) continue;
    const block = byBlock.get(bout.blockKey);
    if (block) block.push(bout);
    else byBlock.set(bout.blockKey, [bout]);
  }
  return new Map([...byBlock].map(([key, own]) => [key, spanOf(own, poolBars)]));
}

/** One of the person's own bouts: what `blockKeyOf` and `eliminationEnd` need of it. */
export type OwnBout = BracketBout & Parameters<typeof blockKeyOf>[0];

/**
 * The blocks the person is busy for, keyed by `blockKey`, in the order their first bout comes:
 * every block they hold a non-voided bout in, with its span (`blockSpans`), a bracket cut once they
 * are out (`eliminationEnd`). A block with no span in `spans` is busy with no known time.
 *
 * `teamBouts`: the bouts of a member's teams that she did not fight (ruling 1275). Her result is
 * her team's, so her team's loss puts her out of a bracket, whoever fought it. They decide when she
 * is out, and nothing else: a block of hers is still one she holds a bout in.
 */
export function busyBlocks(
  own: readonly OwnBout[],
  spans: ReadonlyMap<string, BlockSpan>,
  teamBouts: readonly OwnBout[] = [],
): Map<string, BlockSpan> {
  const busy = new Map<string, BlockSpan>();
  for (const bout of own) {
    const key = blockKeyOf(bout);
    if (key === undefined || bout.status === VOIDED || busy.has(key)) continue;
    const span = spans.get(key) ?? { startMs: null, endMs: null };
    const out =
      bout.phase === 'bracket' && !bout.poolId
        ? eliminationEnd([...own, ...teamBouts].filter((other) => blockKeyOf(other) === key))
        : null;
    busy.set(key, out === null ? span : { ...span, endMs: Date.parse(out) });
  }
  return busy;
}
