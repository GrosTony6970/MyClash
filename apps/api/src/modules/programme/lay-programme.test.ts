import { describe, expect, it } from 'vitest';
import type { ProgrammeBlock, SuggestConfig } from '@myclash/types';
import { layProgramme } from './lay-programme';
import type { TournamentStats } from './suggest-stats';

/** One piste, bouts of 10 minutes with no gap and no rest. The hall is open from 09:00 to 13:00. */
const SHEET = {
  dayStartTime: '09:00',
  dayEndTime: '13:00',
  middayBreakStart: '23:00',
  middayBreakMinutes: 0,
  poolMatchDurationMinutes: 10,
  eliminationMatchDurationMinutes: 10,
  finalsMatchDurationMinutes: 10,
  matchGapSeconds: 0,
  minRestMinutes: 0,
  tournaments: [],
  breakBetweenSessionsMinutes: 0,
  refereeMeetingDurationMinutes: 0,
  arrivalAndGearCheckMinutes: 0,
} as SuggestConfig;

/** A Tournament of one Pool of `pool` bouts, and a bracket of `bracket` with one final. */
const tournament = (id: string, pool: number, bracket = 0): TournamentStats => ({
  id,
  name: id,
  poolRounds: [{ round: 1, perPoolCounts: [pool], drawn: true }] as TournamentStats['poolRounds'],
  poolRoundCount: 1,
  swissMatchCount: 0,
  swissDrawn: false,
  bracketMatchCount: bracket,
  finalsMatchCount: bracket > 0 ? 1 : 0,
  bracketDrawn: true,
});
const lay = (stats: TournamentStats[], days: number, over: Partial<SuggestConfig> = {}) =>
  layProgramme({
    eventId: 'e',
    cfg: { ...SHEET, ...over },
    stats,
    pistes: { sizedOn: () => 1 },
    days,
  });
const bars = (blocks: ProgrammeBlock[]) =>
  blocks.map((b) => `${b.dayIndex} ${b.startTime}-${b.endTime} ${b.competitionId ?? b.nameKind}`);

describe("Suggest inside the Event's days (ruling 1855)", () => {
  it('leaves out what the last day cannot hold, and says how long each part is', () => {
    // Sabre fills Saturday; the Longsword Pools (1 h), bracket (30 min) and final have no room.
    const { blocks, over } = lay([tournament('sabre', 24), tournament('longsword', 6, 4)], 1);
    expect(bars(blocks)).toEqual(['0 09:00-13:00 sabre']);
    expect(over.map((p) => [p.competitionPhase, p.minutes, p.leftOut])).toEqual([
      ['pool', 60, true],
      ['bracket', 30, true],
      ['finals', 10, true],
    ]);
  });

  it('gives them the second day of an Event that has one', () => {
    const { blocks, over } = lay([tournament('sabre', 24), tournament('longsword', 6)], 2);
    expect(bars(blocks)).toEqual(['0 09:00-13:00 sabre', '1 09:00-10:00 longsword']);
    expect(over).toEqual([]);
  });

  it('cuts short a part that starts in time and ends too late, and counts what is missing', () => {
    const { blocks, over, warnings } = lay(
      [tournament('sabre', 18), tournament('longsword', 10)],
      1,
    );
    expect(bars(blocks)).toEqual(['0 09:00-12:00 sabre', '0 12:00-13:00 longsword']);
    expect(over).toMatchObject([{ competitionId: 'longsword', minutes: 40, leftOut: false }]);
    expect(warnings).toMatchObject([
      { blockId: 'new-1', overflowMinutes: 40, suggestedEndTime: '13:40' },
    ]);
  });

  it('says nothing of a first day that fills up: the second has room', () => {
    const { blocks, over, warnings } = lay(
      [tournament('sabre', 18), tournament('longsword', 10), tournament('rapier', 6)],
      2,
    );
    expect(bars(blocks).at(-1)).toBe('1 09:00-10:00 rapier');
    expect(over).toEqual([]);
    // Its bar alone says it is too short.
    expect(warnings).toMatchObject([{ blockId: 'new-1', overflowMinutes: 40 }]);
  });

  it('names a part longer than a whole day: no day can hold it', () => {
    const { over } = lay([tournament('sabre', 30)], 3);
    expect(over).toMatchObject([{ competitionId: 'sabre', minutes: 60, leftOut: false }]);
  });

  it('puts no break and no Lunch after the last day', () => {
    const { blocks } = lay([tournament('sabre', 24)], 1, {
      breakBetweenSessionsMinutes: 15,
      middayBreakStart: '12:00',
      middayBreakMinutes: 60,
    });
    expect(bars(blocks)).toEqual(['0 09:00-13:00 sabre']);
  });

  it('goes to the next day when Lunch ends the day, with no empty bar behind it', () => {
    const lunch = { middayBreakStart: '12:00', middayBreakMinutes: 60 };
    const { blocks } = lay([tournament('sabre', 18), tournament('longsword', 6)], 2, lunch);
    expect(bars(blocks)).toEqual([
      '0 09:00-12:00 sabre',
      '0 12:00-13:00 lunch',
      '1 09:00-10:00 longsword',
    ]);
  });
});
