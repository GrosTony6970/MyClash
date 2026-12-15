import type { Logger } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  blockKeyOf,
  blockSpans,
  busyBlocks,
  poolBarKey,
  type BlockPhase,
  type OwnBout,
  type SpanBout,
} from '@myclash/schedule-core';
import { sideKey } from '@myclash/types/side-key';
import { deriveMatchOutcome } from '../fighters/recent-matches';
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
 * them, with its teams and result (`duty-windows.ts`), and the Pool-phase programme bars
 * (`pool-block-ends.ts`). A member's bracket ends when her team is out (ruling 1275).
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
  const { pools, phases, barOf, tournamentIds } = blocksNamed(matches);
  const [poolBouts, phaseBouts, bars] = await Promise.all([
    resolvePoolBouts(db, logger, eventId, [...pools.keys()]),
    resolvePhaseBouts(db, logger, eventId, [...phases.keys()]),
    resolvePoolBlocks(db, logger, eventId, [...tournamentIds]),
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
    new Map([...barOf].map(([poolId, key]) => [poolId, bars.get(key) ?? []])),
  );
  const busy = busyBlocks(matches, spans, teamBracketBouts(matches, phaseBouts));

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
 * The bouts of her teams in her brackets that are not on her page (ruling 1275). Her result is her
 * team's (ruling 1131): Anna fought Lyon's won quarter-final, Ben the lost semi-final, and Anna is
 * out with Lyon. Her page lists only what she fought (ruling 1182), so these come from the bracket
 * read: every bout of the phase. Her team there is the team of her side in each of her bouts of
 * the phase, a team she left included. Only when she is out reads them (`busyBlocks`).
 */
function teamBracketBouts(
  matches: readonly ScheduleMatch[],
  phaseBouts: readonly BlockBoutWindow[],
): OwnBout[] {
  const rowOf = new Map(phaseBouts.map((bout) => [bout.id, bout]));
  const teamsOf = new Set<string>(); // `${phaseId}:${teamId}`
  for (const m of matches) {
    const row = m.phase === 'bracket' && !m.poolId ? rowOf.get(m.id) : undefined;
    const team = row && (m.isRed ? row.teams.red : row.teams.blue);
    if (team) teamsOf.add(`${m.phaseId}:${team}`);
  }
  const listed = new Set(matches.map((m) => m.id));
  return phaseBouts.flatMap((bout): OwnBout[] => {
    const { red, blue, winner, endReason } = bout.teams;
    const side = teamsOf.has(`${bout.phaseId}:${red}`)
      ? 'red'
      : teamsOf.has(`${bout.phaseId}:${blue}`)
        ? 'blue'
        : null;
    if (side === null || listed.has(bout.id)) return [];
    const result = {
      winnerSideId: sideKey(null, winner),
      redSideId: sideKey(null, red),
      blueSideId: sideKey(null, blue),
      endReason,
    };
    return [
      {
        status: bout.status,
        outcome: bout.status === 'completed' ? deriveMatchOutcome(result, side) : null,
        scheduledAt: isoOf(bout.startMs),
        // Its end as the bracket read resolved it, a planned length or the next bout.
        durationMinutes: null,
        fallbackEndsAt: isoOf(bout.endMs),
        poolId: null,
        phaseId: bout.phaseId,
        phase: 'bracket',
      },
    ];
  });
}

/**
 * Her Pools and her bracket and Swiss phases, named, and each Pool's Tournament (its bars). One
 * entry per block, in the order its first bout comes: a Map keeps the first insertion's place,
 * and every bout of a block carries the same names.
 */
function blocksNamed(matches: readonly ScheduleMatch[]) {
  const pools = new Map<string, Omit<PoolSpan, 'startsAt' | 'endsAt'>>();
  const phases = new Map<string, Omit<PhaseSpan, 'startsAt' | 'endsAt'>>();
  // Each Pool's bar key (`poolBarKey`): its Tournament and its own pool round (0314).
  const barOf = new Map<string, string>();
  const tournamentIds = new Set<string>();
  for (const m of matches) {
    if (m.poolId) {
      pools.set(m.poolId, {
        poolId: m.poolId,
        poolName: m.poolName,
        tournamentName: m.tournamentName,
      });
      if (m.tournamentId) {
        barOf.set(m.poolId, poolBarKey(m.tournamentId, m.poolRound));
        tournamentIds.add(m.tournamentId);
      }
    } else if (m.phase === 'bracket' || m.phase === 'swiss') {
      phases.set(m.phaseId, {
        phaseId: m.phaseId,
        kind: m.phase,
        tournamentName: m.tournamentName,
      });
    }
  }
  return { pools, phases, barOf, tournamentIds };
}

const isoOf = (ms: number | null): string | null =>
  ms === null ? null : new Date(ms).toISOString();
