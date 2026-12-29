import type { SupabaseClient } from '@supabase/supabase-js';
import type { BarName, ProgrammeBlock, SuggestConfig } from '@myclash/types';
import { databaseFailed } from '../../common/database-failed';
import type { EventClock } from '../../common/event-clock';
import {
  assertInDayHours,
  goesOutside,
  isOutsideDay,
  spanOf,
  spanOnDay,
  type PlacedSpan,
  type TimedOnDay,
} from '../schedule/day-hours-guard';
import type { HeldWindow } from '../schedule/held-windows';
import { resolveMatchLengths } from '../schedule/match-lengths';
import { plannedLengthOf } from '../schedule/planned-length';
import type { BlockMovePlan, MoveCandidateMatch, MoveDayBlock } from './block-move-plan';
import { barNameOf, poolRoundCountOf } from './block-row';
import { readProgrammeSheet } from './programme-sheet';

/** The programme's own doors to the hours of the day (ruling 1878): its bars, a shift, Generate. */

/** A bar about to be written: what a save sends, or a stored one with its new times. */
type BarToWrite = TimedOnDay &
  Pick<ProgrammeBlock, 'blockType' | 'label'> & {
    [K in 'nameKind' | 'competitionId' | 'competitionPhase' | 'competitionRound']?:
      ProgrammeBlock[K] | null;
  } & {
    /** Where it stands now, for a bar that is stored. */
    was?: TimedOnDay | undefined;
  };

const placedBar = ({ was, ...bar }: BarToWrite, name: BarName | null = null): PlacedSpan => ({
  ...spanOnDay(bar),
  thing: { kind: 'bar', name },
  ...(was && { was: spanOnDay(was) }),
});

/** Bars are written inside the hours of their day, or none is. The refusal names the first one out. */
export async function assertBarsInHours(
  db: SupabaseClient,
  eventId: string,
  bars: readonly BarToWrite[],
): Promise<void> {
  if (bars.length === 0) return;
  const sheet = await readProgrammeSheet(db, eventId);
  const outside = bars.filter((bar) => goesOutside(sheet, placedBar(bar)));
  const [first] = outside;
  if (!first) return;
  const tournament = await tournamentOf(db, first.competitionId);
  const name = barNameOf({
    blockType: first.blockType,
    label: first.label,
    nameKind: first.nameKind ?? null,
    competitionName: tournament?.name ?? null,
    competitionPhase: first.competitionPhase ?? null,
    competitionRound: first.competitionRound ?? 1,
    competitionRounds: tournament ? poolRoundCountOf(tournament.format_json) : 1,
  });
  assertInDayHours(sheet, [
    placedBar(first, name),
    ...outside.slice(1).map((bar) => placedBar(bar)),
  ]);
}

async function tournamentOf(db: SupabaseClient, id: string | null | undefined) {
  if (!id) return null;
  const { data, error } = await db
    .from('tournaments')
    .select('name, format_json')
    .eq('id', id)
    .maybeSingle();
  if (error) throw databaseFailed('the read of tournaments', error);
  return data as { name: string; format_json: unknown } | null;
}

/** A bout a shift may retime, with what its length is worked out from. */
export interface ShiftCandidate extends MoveCandidateMatch {
  phaseId: string;
  plannedDurationOverrideMinutes: number | null;
}

/** The bars and the bouts of a shift stay inside the hours of the day, or nothing moves (1877). */
export async function assertShiftInHours(
  db: SupabaseClient,
  { eventId, dayIndex, clock }: { eventId: string; dayIndex: number; clock: EventClock },
  { matchShifts, blockShifts }: Pick<BlockMovePlan, 'matchShifts' | 'blockShifts'>,
  read: { dayBlocks: readonly MoveDayBlock[]; candidateMatches: readonly ShiftCandidate[] },
): Promise<void> {
  const sheet = await readProgrammeSheet(db, eventId);
  const barOf = new Map(read.dayBlocks.map((bar) => [bar.id, bar]));
  const boutOf = new Map(read.candidateMatches.map((bout) => [bout.id, bout]));
  const moved = matchShifts.flatMap(({ id }) => boutOf.get(id) ?? []);
  const lengths = await resolveMatchLengths(db, eventId, moved, sheet);
  const placedBout = (id: string, at: string | null | undefined) =>
    at ? spanOf(at, plannedLengthOf(lengths, id), { kind: 'bout', matchId: id }, clock) : null;
  assertInDayHours(sheet, [
    ...blockShifts.map(({ id, startMin, endMin }): PlacedSpan => {
      const stored = barOf.get(id)!;
      const was = { dayIndex, startMin: stored.startMin, endMin: stored.endMin };
      return { dayIndex, startMin, endMin, thing: { kind: 'bar', name: stored.name }, was };
    }),
    ...matchShifts.flatMap(({ id, scheduledAt }) => {
      const span = placedBout(id, scheduledAt);
      const was = placedBout(id, boutOf.get(id)?.scheduledAt);
      return span ? { ...span, ...(was && { was }) } : [];
    }),
  ]);
}

/**
 * What Generate laid, in two: the bouts inside the hours of the day each one is on, and the ids of the
 * others, which lose their place and wait with the unplaced ones. A round that goes on on Sunday is
 * judged by Sunday's hours.
 */
export function splitByHours(
  laid: readonly HeldWindow[],
  sheet: SuggestConfig,
  clock: EventClock,
): { inside: HeldWindow[]; outside: Set<string> } {
  const outside = new Set<string>();
  for (const { matchId, startMs, endMs } of laid) {
    const minutes = (endMs - startMs) / 60_000;
    const thing = { kind: 'bout', matchId } as const;
    const span = spanOf(new Date(startMs).toISOString(), minutes, thing, clock);
    if (span && isOutsideDay(sheet, span)) outside.add(matchId);
  }
  return { inside: laid.filter(({ matchId }) => !outside.has(matchId)), outside };
}
