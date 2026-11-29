import type { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  blockKeyOf,
  blockSpans,
  busyBlocks,
  type BlockPhase,
  type SpanBout,
} from '@myclash/schedule-core';
import {
  resolvePhaseBouts,
  resolvePoolBouts,
  type BlockBoutWindow,
} from '../schedule/duty-windows';
import { resolvePoolBlocks } from '../schedule/pool-block-ends';
import type { PhaseSpan, PoolSpan, ScheduleMatch } from './public-schedule.service';

/**
 * The spans of a fighter's blocks on her schedule: each Pool, Swiss phase and bracket phase she
 * holds a bout in (rulings 1131, 1139). The rule is `busyBlocks` in `@myclash/schedule-core`, the
 * schedule board's too; this reads what it needs — every bout of those blocks, whoever fights
 * them (`duty-windows.ts`), and the Pool-phase programme bars (`pool-block-ends.ts`).
 *
 * A failed bout or bar read throws (ruling 1138): her schedule fails loud rather than look free.
 * Plain function taking `db`, no authorization: the schedule service decides who may read.
 */
export async function fightSpans(
  db: SupabaseClient,
  logger: Pick<Logger, 'warn'>,
  eventId: string,
  matches: readonly ScheduleMatch[],
): Promise<{ poolSpans: PoolSpan[]; phaseSpans: PhaseSpan[] }> {
  const { pools, phases, tournamentOf } = blocksNamed(matches);
  const [poolBouts, phaseBouts, bars] = await Promise.all([
    resolvePoolBouts(db, logger, eventId, [...pools.keys()]),
    resolvePhaseBouts(db, logger, eventId, [...phases.keys()]),
    resolvePoolBlocks(db, logger, eventId, [...new Set(tournamentOf.values())]),
  ]);
  const keyed = (bout: BlockBoutWindow, phase: BlockPhase | undefined): SpanBout[] => {
    const blockKey = blockKeyOf({ ...bout, phase });
    return blockKey === undefined ? [] : [{ ...bout, blockKey }];
  };
  const spans = blockSpans(
    [
      ...poolBouts.flatMap((bout) => keyed(bout, 'pool')),
      ...phaseBouts.flatMap((bout) => keyed(bout, phases.get(bout.phaseId)?.kind)),
    ],
    new Map([...tournamentOf].map(([poolId, t]) => [poolId, bars.get(t) ?? []])),
  );
  const busy = busyBlocks(matches, spans);

  // Only a block she is busy for: one whose every bout of hers is voided is none.
  const times = (key: string | undefined) => {
    const span = key === undefined ? undefined : busy.get(key);
    return span ? { startsAt: isoOf(span.startMs), endsAt: isoOf(span.endMs) } : null;
  };
  return {
    poolSpans: [...pools.values()].flatMap((pool) => {
      const at = times(blockKeyOf({ poolId: pool.poolId }));
      return at ? [{ ...pool, ...at }] : [];
    }),
    phaseSpans: [...phases.values()].flatMap((phase) => {
      const at = times(blockKeyOf({ poolId: null, phaseId: phase.phaseId, phase: phase.kind }));
      return at ? [{ ...phase, ...at }] : [];
    }),
  };
}

/**
 * Her Pools and her bracket and Swiss phases, named, and each Pool's Tournament (its bars). One
 * entry per block, in the order its first bout comes: a Map keeps the first insertion's place,
 * and every bout of a block carries the same names.
 */
function blocksNamed(matches: readonly ScheduleMatch[]) {
  const pools = new Map<string, Omit<PoolSpan, 'startsAt' | 'endsAt'>>();
  const phases = new Map<string, Omit<PhaseSpan, 'startsAt' | 'endsAt'>>();
  const tournamentOf = new Map<string, string>();
  for (const m of matches) {
    if (m.poolId) {
      pools.set(m.poolId, {
        poolId: m.poolId,
        poolName: m.poolName,
        tournamentName: m.tournamentName,
      });
      if (m.tournamentId) tournamentOf.set(m.poolId, m.tournamentId);
    } else if (m.phase === 'bracket' || m.phase === 'swiss') {
      phases.set(m.phaseId, {
        phaseId: m.phaseId,
        kind: m.phase,
        tournamentName: m.tournamentName,
      });
    }
  }
  return { pools, phases, tournamentOf };
}

const isoOf = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();
