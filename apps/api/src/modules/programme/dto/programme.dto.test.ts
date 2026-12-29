import { describe, expect, it } from 'vitest';
import {
  CreateBlockDto,
  DelayDayDto,
  MoveBlockDto,
  PROGRAMME_CONFIG_DEFAULTS,
  ResizeBlockDto,
  SaveProgrammeDto,
  programmeConfigSchema,
} from './programme.dto';

const TOURNAMENT = '11111111-1111-4111-8111-111111111111';

describe('programmeConfigSchema, the planner sheet', () => {
  it('holds the defaults ADR-018 names, and no Swiss length of its own', () => {
    expect(PROGRAMME_CONFIG_DEFAULTS).toEqual({
      dayStartTime: '08:00',
      dayEndTime: '19:00',
      dayHours: [],
      middayBreakStart: '12:00',
      middayBreakMinutes: 60,
      poolMatchDurationMinutes: 5,
      eliminationMatchDurationMinutes: 8,
      finalsMatchDurationMinutes: 10,
      matchGapSeconds: 10,
      minRestMinutes: 10,
      tournaments: [],
      breakBetweenSessionsMinutes: 10,
      refereeMeetingDurationMinutes: 30,
      arrivalAndGearCheckMinutes: 90,
    });
  });

  it('accepts its own defaults', () => {
    // Zod 4's `.default()` returns its value without validating it, so a
    // default of 0 on a length above zero would still parse `{}`. Only a
    // second pass through the schema catches it.
    expect(programmeConfigSchema.safeParse(PROGRAMME_CONFIG_DEFAULTS).success).toBe(true);
  });

  it('fills a stored sheet that lacks a field', () => {
    const sheet = programmeConfigSchema.parse({ poolMatchDurationMinutes: 7 });
    expect(sheet.poolMatchDurationMinutes).toBe(7);
    expect(sheet.finalsMatchDurationMinutes).toBe(10);
  });

  it('keeps a blank Swiss length blank, so a Swiss bout takes the pool length', () => {
    expect(programmeConfigSchema.parse({})).not.toHaveProperty('swissMatchDurationMinutes');
  });

  it.each([0, -5, 7.5])('refuses an Event length of %s', (minutes) => {
    expect(programmeConfigSchema.safeParse({ finalsMatchDurationMinutes: minutes }).success).toBe(
      false,
    );
  });

  it.each([0, -5, 7.5])('refuses a Tournament length of %s', (minutes) => {
    const sheet = {
      tournaments: [{ tournamentId: TOURNAMENT, poolMatchDurationMinutes: minutes }],
    };
    expect(programmeConfigSchema.safeParse(sheet).success).toBe(false);
  });

  it('refuses the fields ADR-021 removed', () => {
    expect(programmeConfigSchema.safeParse({ parallelLiceCount: 2 }).success).toBe(false);
    expect(programmeConfigSchema.safeParse({ middayBreakEnd: '13:00' }).success).toBe(false);
  });

  it('refuses a Tournament row that does not name a Tournament id', () => {
    const sheet = { tournaments: [{ tournamentId: 't-1', poolMatchDurationMinutes: 7 }] };
    expect(programmeConfigSchema.safeParse(sheet).success).toBe(false);
  });

  it.each([
    'middayBreakMinutes',
    'poolMatchDurationMinutes',
    'swissMatchDurationMinutes',
    'eliminationMatchDurationMinutes',
    'finalsMatchDurationMinutes',
    'minRestMinutes',
    'breakBetweenSessionsMinutes',
    'refereeMeetingDurationMinutes',
    'arrivalAndGearCheckMinutes',
  ])('takes a %s of a day and refuses a longer one', (field) => {
    expect(programmeConfigSchema.safeParse({ [field]: 1440 }).success).toBe(true);
    expect(programmeConfigSchema.safeParse({ [field]: 1441 }).success).toBe(false);
  });

  it("holds a Tournament's own numbers and the count of rows to the same bounds", () => {
    const row = (i: number, over = {}) => ({
      tournamentId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
      ...over,
    });
    const takes = (tournaments: object[]) =>
      programmeConfigSchema.safeParse({ tournaments }).success;
    expect(takes([row(1, { minRestMinutes: 1441 })])).toBe(false);
    expect(takes([row(1, { poolMatchDurationMinutes: 1441 })])).toBe(false);
    expect(takes(Array.from({ length: 500 }, (_, i) => row(i)))).toBe(true);
    expect(takes(Array.from({ length: 501 }, (_, i) => row(i)))).toBe(false);
  });

  it('refuses two rows for one Tournament', () => {
    const sheet = {
      tournaments: [
        { tournamentId: TOURNAMENT, poolMatchDurationMinutes: 7 },
        { tournamentId: TOURNAMENT, finalsMatchDurationMinutes: 12 },
      ],
    };
    expect(programmeConfigSchema.safeParse(sheet).success).toBe(false);
  });
});

describe('the times of a bar', () => {
  const bar = (startTime: string, endTime: string) =>
    CreateBlockDto.schema.safeParse({
      dayIndex: 0,
      blockType: 'break',
      label: 'Lunch',
      startTime,
      endTime,
    }).success;

  it('refuses a new bar that does not end after it starts', () => {
    expect(bar('12:00', '13:00')).toBe(true);
    expect(bar('14:00', '13:00')).toBe(false);
    expect(bar('13:00', '13:00')).toBe(false);
  });

  const TIMES = ['99:99', '24:01', '12:60', '9:30', ':30'];

  it.each(TIMES)('refuses %s at every door, as a start and as an end', (time) => {
    const refused = (
      schema: { safeParse: (body: unknown) => { success: boolean } },
      body: unknown,
    ) => expect(schema.safeParse(body).success).toBe(false);
    expect(bar(time, '24:00')).toBe(false);
    expect(bar('00:00', time)).toBe(false);
    refused(MoveBlockDto.schema, { newStartTime: time });
    refused(ResizeBlockDto.schema, { newStartTime: time });
    refused(ResizeBlockDto.schema, { newEndTime: time });
    refused(DelayDayDto.schema, { dayIndex: 0, fromTime: time, deltaMinutes: 5 });
    refused(programmeConfigSchema, { dayStartTime: time });
    const saved = (startTime: string, endTime: string) =>
      SaveProgrammeDto.schema
        .safeParse({
          blocks: [
            {
              id: 'b',
              dayIndex: 0,
              sortOrder: 0,
              blockType: 'break',
              label: 'Lunch',
              liceCount: 0,
              startTime,
              endTime,
            },
          ],
          seen: [],
        })
        .error?.issues.map((issue) => issue.path.join('.'));
    expect(saved(time, '24:00')).toEqual(['blocks.0.startTime']);
    expect(saved('00:00', time)).toEqual(['blocks.0.endTime']);
  });

  it('lets a bar end at midnight, and a drop on the last row reach the sentence of the move', () => {
    expect(bar('23:00', '24:00')).toBe(true);
    expect(ResizeBlockDto.schema.safeParse({ newEndTime: '24:00' }).success).toBe(true);
    expect(MoveBlockDto.schema.safeParse({ newStartTime: '24:00' }).success).toBe(true);
    expect(bar('24:00', '24:00')).toBe(false);
  });
});
