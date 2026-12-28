import type { BlockWarning, PartOver, ProgrammeBlock, SuggestConfig } from '@myclash/types';
import { hoursInMinutes, hoursOfDay } from '@myclash/schedule-core';
import { hhmmToMinutes } from '@myclash/time';
import { sheetLengthFor, sheetRestFor } from '../schedule/planned-length';
import { clampedMinToTime } from './block-move-plan';
import { barNameOf } from './block-row';
import { computeNeededMin } from './needed-minutes';
import type { PartLices } from './part-lices';
import { poolBottleneckMinutes } from './pool-bottleneck';
import type { TournamentStats } from './suggest-stats';

/** What Suggest plans from: the sheet, the Tournaments' parts, their pistes and the Event's days. */
export interface LayoutInput {
  eventId: string;
  cfg: SuggestConfig;
  stats: readonly TournamentStats[];
  pistes: Pick<PartLices, 'sizedOn'>;
  days: number;
}

export interface ProgrammeLayout {
  blocks: ProgrammeBlock[];
  warnings: BlockWarning[];
  /** What the days cannot hold: the parts left out, and the ones cut short. */
  over: PartOver[];
}

/** A part of a Tournament, as its bar names it. */
type Part = Pick<
  ProgrammeBlock,
  'competitionId' | 'competitionName' | 'competitionPhase' | 'estimated'
> &
  Partial<Pick<ProgrammeBlock, 'competitionRound' | 'competitionRounds'>>;

/** The walk of the Event's days, one bar after the other, from the opening hour of each. */
class DayWalk {
  readonly blocks: ProgrammeBlock[] = [];
  readonly warnings: BlockWarning[] = [];
  readonly over: PartOver[] = [];
  private day = 0;
  private cursor: number;
  private lunchDone = false;

  constructor(private readonly input: LayoutInput) {
    this.cursor = this.dayStart;
  }

  /** The hours of the day it stands on (ruling 1875). */
  private get dayStart(): number {
    return hoursInMinutes(hoursOfDay(this.input.cfg, this.day)).startMin;
  }
  private get dayEnd(): number {
    return hoursInMinutes(hoursOfDay(this.input.cfg, this.day)).endMin;
  }

  /** Every day of the Event is full. */
  private get full(): boolean {
    return this.day >= this.input.days;
  }

  /** A bar of no Tournament. One of zero minutes means "none": the save refuses it. */
  bar(blockType: 'admin' | 'break', nameKind: ProgrammeBlock['nameKind'], minutes: number): void {
    if (this.full) return;
    // Cut at the end of the day, where its bouts end too.
    const given = Math.min(minutes, this.dayEnd - this.cursor);
    if (given > 0) this.push({ blockType, nameKind }, given);
    this.advance(minutes);
  }

  /** A part of a Tournament, after Lunch when it is time. It takes what is left of the day. */
  part(part: Part, neededMin: number, liceCount: number): void {
    this.lunchWhenDue();
    const needed = Math.ceil(neededMin);
    if (this.full) {
      this.over.push({ ...overOf(part), minutes: needed, leftOut: true });
      return;
    }
    const given = Math.min(needed, this.dayEnd - this.cursor);
    const from = this.cursor;
    const id = this.push({ blockType: 'competition', ...part, liceCount }, given);
    if (given < neededMin) {
      const minutes = Math.ceil(neededMin - given);
      this.warnings.push({
        blockId: id,
        bar: barNameOf(this.blocks.at(-1)!),
        code: 'too_short',
        suggestedEndTime: clampedMinToTime(from + needed),
        overflowMinutes: minutes,
      });
      // On any day: its bouts have no place after the end of it, and no bar on the next one.
      this.over.push({ ...overOf(part), minutes, leftOut: false });
    }
    this.advance(needed);
  }

  private lunchWhenDue(): void {
    const { middayBreakStart, middayBreakMinutes } = this.input.cfg;
    const noon = hhmmToMinutes(middayBreakStart);
    if (this.lunchDone || this.cursor < noon) return;
    this.lunchDone = true;
    // A day that opens in the evening has none.
    if (this.dayStart < noon + middayBreakMinutes) this.bar('break', 'lunch', middayBreakMinutes);
  }

  private push(
    block: Pick<ProgrammeBlock, 'blockType'> & Partial<ProgrammeBlock>,
    minutes: number,
  ): string {
    const sortOrder = this.blocks.length;
    const id = `new-${sortOrder}`;
    this.blocks.push({
      id,
      eventId: this.input.eventId,
      dayIndex: this.day,
      sortOrder,
      label: null,
      nameKind: null,
      competitionId: null,
      competitionName: null,
      competitionPhase: null,
      competitionRound: 1,
      competitionRounds: 1,
      workshopId: null,
      liceCount: 0,
      startTime: clampedMinToTime(this.cursor),
      endTime: clampedMinToTime(this.cursor + minutes),
      colorHex: null,
      generatedAt: null,
      // A competition block says whether its part is drawn (ruling 75); a bar never is estimated.
      estimated: false,
      ...block,
    });
    return id;
  }

  private advance(minutes: number): void {
    this.cursor += minutes;
    if (this.cursor < this.dayEnd) return;
    this.day += 1;
    this.cursor = this.dayStart;
    this.lunchDone = false;
  }
}

const overOf = (part: Part) => ({
  competitionId: part.competitionId!,
  competitionName: part.competitionName,
  competitionPhase: part.competitionPhase,
  competitionRound: part.competitionRound ?? 1,
  competitionRounds: part.competitionRounds ?? 1,
});

/**
 * Suggest's programme: registration and the referees' meeting, then every Tournament's Pools, its
 * Swiss rounds, and its bracket, with Lunch when it is time. It stays inside the Event's days: what
 * the last one cannot hold is in `over`, and has no bar. Pure: the reads are the caller's.
 */
export function layProgramme(input: LayoutInput): ProgrammeLayout {
  const { cfg } = input;
  const walk = new DayWalk(input);
  walk.bar('admin', 'registration', cfg.arrivalAndGearCheckMinutes);
  walk.bar('admin', 'referee_meeting', cfg.refereeMeetingDurationMinutes);
  for (const t of input.stats) layPools(walk, input, t);
  for (const t of input.stats) laySwiss(walk, input, t);
  for (const t of input.stats) layBracket(walk, input, t);
  const { blocks, warnings, over } = walk;
  return { blocks, warnings, over };
}

/** One bar per pool round, round 2 after round 1 (S2 part 2), and a break after each. */
function layPools(walk: DayWalk, { cfg, pistes }: LayoutInput, t: TournamentStats): void {
  for (const { round, perPoolCounts, drawn } of t.poolRounds) {
    // Every piste of the part, as its other bars: more Pools may be drawn.
    const lices = pistes.sizedOn(t.id, 'pool', round);
    // Pools run strict one-per-lice, so wall-clock = the busiest lice, not ceil(total / lices),
    // with each Pool's mid-Pool rest as Generate lays it.
    const neededMin = poolBottleneckMinutes(
      perPoolCounts,
      lices,
      sheetLengthFor('pool', cfg, t.id),
      cfg.matchGapSeconds,
      sheetRestFor(cfg, t.id),
    );
    const part = {
      ...partOf(t, 'pool', !drawn),
      competitionRound: round,
      // Round 1 of two says "round 1": the format's count, as the block read back gives it.
      competitionRounds: t.poolRoundCount,
    };
    walk.part(part, neededMin, lices);
    walk.bar('break', 'break', cfg.breakBetweenSessionsMinutes);
  }
}

/**
 * One bar per Tournament, for the WHOLE Swiss phase (decision 7): rounds are placed into it as they
 * are paired. A round spreads ACROSS pistes, so the bar claims every piste of its part.
 */
function laySwiss(walk: DayWalk, { cfg, pistes }: LayoutInput, t: TournamentStats): void {
  if (t.swissMatchCount === 0) return;
  const lices = pistes.sizedOn(t.id, 'swiss', 1);
  const length = sheetLengthFor('swiss', cfg, t.id);
  const neededMin = computeNeededMin(t.swissMatchCount, lices, length, cfg.matchGapSeconds);
  walk.part(partOf(t, 'swiss', !t.swissDrawn), neededMin, lices);
  walk.bar('break', 'break', cfg.breakBetweenSessionsMinutes);
}

/**
 * Elimination rounds run at the elimination length; the final round (gold + bronze) has its own
 * Finals bar, at the finals length.
 */
function layBracket(walk: DayWalk, { cfg, pistes }: LayoutInput, t: TournamentStats): void {
  const bars = [
    ['bracket', 'elimination', t.bracketMatchCount - t.finalsMatchCount],
    ['finals', 'finals', t.finalsMatchCount],
  ] as const;
  if (t.bracketMatchCount === 0) return;
  for (const [phase, kind, count] of bars) {
    if (count === 0) continue;
    const lices = pistes.sizedOn(t.id, phase, 1);
    const length = sheetLengthFor(kind, cfg, t.id);
    const neededMin = computeNeededMin(count, lices, length, cfg.matchGapSeconds);
    walk.part(partOf(t, phase, !t.bracketDrawn), neededMin, lices);
  }
}

const partOf = (
  t: TournamentStats,
  competitionPhase: NonNullable<ProgrammeBlock['competitionPhase']>,
  estimated: boolean,
): Part => ({ competitionId: t.id, competitionName: t.name, competitionPhase, estimated });
