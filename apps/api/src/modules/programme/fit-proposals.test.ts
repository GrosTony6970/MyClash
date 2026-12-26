import { describe, expect, it } from 'vitest';
import type { FitProposal, SuggestConfig } from '@myclash/types';
import { programmeConfigSchema } from './dto/programme.dto';
import { fitProposals } from './fit-proposals';
import { layProgramme } from './lay-programme';
import type { TournamentStats } from './suggest-stats';

/** Saturday only, one piste, 09:00 to 18:00, an hour for lunch, 15 minutes between two sessions. */
const SHEET: SuggestConfig = programmeConfigSchema.parse({
  dayStartTime: '09:00',
  dayEndTime: '18:00',
  middayBreakStart: '12:00',
  middayBreakMinutes: 60,
  poolMatchDurationMinutes: 6,
  eliminationMatchDurationMinutes: 8,
  finalsMatchDurationMinutes: 10,
  matchGapSeconds: 0,
  minRestMinutes: 10,
  breakBetweenSessionsMinutes: 15,
  refereeMeetingDurationMinutes: 0,
  arrivalAndGearCheckMinutes: 0,
});
/** One Tournament: one Pool of `pool` bouts, a bracket of `bracket` with one final. */
const stats = (pool: number, bracket: number): TournamentStats[] => [
  {
    id: 't-1',
    name: 'Sabre',
    poolRounds: [{ round: 1, perPoolCounts: [pool], drawn: true }] as TournamentStats['poolRounds'],
    poolRoundCount: 1,
    swissMatchCount: 0,
    swissDrawn: false,
    bracketMatchCount: bracket,
    finalsMatchCount: 1,
    bracketDrawn: true,
  },
];
const inputOf = (pool: number, bracket: number, over: Partial<SuggestConfig> = {}) => ({
  eventId: 'e',
  cfg: { ...SHEET, ...over },
  stats: stats(pool, bracket),
  pistes: { sizedOn: () => 1 },
  days: 1,
});
const said = (proposals: FitProposal[]) =>
  proposals.map((p) => [
    p.changes.map((c) => `${c.step} ${c.value}`).join(' + '),
    p.gives,
    p.enough,
  ]);

describe('the ways to make a programme fit (rulings 1856 to 1858)', () => {
  it('proposes nothing when all of it fits', () => {
    expect(fitProposals(inputOf(20, 8))).toEqual([]);
  });

  it('goes only as far as it must when one change is enough', () => {
    // Three minutes too much.
    const input = inputOf(60, 12);
    const proposals = fitProposals(input);
    const start = proposals.find((p) => p.changes[0]!.step === 'day_start')!;
    expect(start).toMatchObject({ enough: true });
    // Not 08:00: the mildest quarter of an hour that fits.
    expect(start.changes[0]!.value > '08:00').toBe(true);
    expect(proposals.every((p) => p.changes.length === 1)).toBe(true);
    // One is enough, so nothing is taken together, and no line comes twice.
    expect(new Set(proposals.map((p) => p.changes[0]!.step)).size).toBe(proposals.length);
  });

  it('lists each change alone, then takes them together in the ruled order', () => {
    expect(said(fitProposals(inputOf(70, 24)))).toEqual([
      ['day_start 08:00', 60, false],
      ['day_end 20:00', 120, false],
      ['lunch 30', 30, false],
      ['breaks 0', 15, false],
      ['pool_rest 5', 5, false],
      ['pool_bouts 1', 70, false],
      ['elimination_bouts 1', 23, false],
      ['finals_bouts 1', 1, false],
      // Not 20:00: a quarter of an hour is given back.
      ['day_start 08:00 + day_end 19:45', 159, true],
    ]);
  });

  it('says what the planner does with the sheet it proposes', () => {
    const input = inputOf(70, 24);
    const missing = (cfg: SuggestConfig) =>
      layProgramme({ ...input, cfg }).over.reduce((sum, part) => sum + part.minutes, 0);
    const proposals = fitProposals(input);
    expect(proposals.length).toBeGreaterThan(3);
    for (const p of proposals) {
      expect(p.gives).toBe(missing(input.cfg) - missing(p.sheet));
      expect(p.enough).toBe(missing(p.sheet) === 0);
      // "Apply" saves it: the API must take it.
      expect(programmeConfigSchema.parse(p.sheet)).toEqual(p.sheet);
    }
  });

  it('never goes past the ruled limits, and offers no "together" when it is not enough', () => {
    const proposals = fitProposals(inputOf(300, 60));
    expect(proposals.some((p) => p.enough)).toBe(false);
    expect(said(proposals).map(([changes]) => changes)).toEqual(
      expect.arrayContaining(['day_start 08:00', 'day_end 20:00']),
    );
    for (const { sheet } of proposals) {
      expect(sheet.dayStartTime >= '08:00' && sheet.dayEndTime <= '20:00').toBe(true);
      expect(sheet.middayBreakMinutes).toBeGreaterThanOrEqual(30);
      expect(sheet.minRestMinutes).toBeGreaterThanOrEqual(5);
      expect(sheet.poolMatchDurationMinutes).toBeGreaterThanOrEqual(5);
      expect(sheet.eliminationMatchDurationMinutes).toBeGreaterThanOrEqual(7);
    }
  });

  it('changes nothing the organiser already set past a limit', () => {
    // Open from 07:00 to 22:00, a Lunch of 20 minutes, no rest, bouts of 3 minutes.
    const steps = fitProposals(
      inputOf(600, 60, {
        dayStartTime: '07:00',
        dayEndTime: '22:00',
        middayBreakMinutes: 20,
        minRestMinutes: 0,
        poolMatchDurationMinutes: 3,
      }),
    ).flatMap((p) => p.changes.map((c) => c.step));
    for (const step of ['day_start', 'day_end', 'lunch', 'pool_rest', 'pool_bouts']) {
      expect(steps).not.toContain(step);
    }
  });

  it('takes one minute off a Swiss bout, not two, when its length is the one of the Pools', () => {
    const [sabre] = stats(20, 1);
    const swiss = { ...sabre!, swissMatchCount: 60, bracketMatchCount: 0, finalsMatchCount: 0 };
    const input = { ...inputOf(20, 1, { poolMatchDurationMinutes: 10 }), stats: [swiss] };
    const proposals = fitProposals(input);
    expect(proposals.flatMap((p) => p.changes.map((c) => c.step))).not.toContain('swiss_bouts');
    for (const { sheet } of proposals) expect(sheet.swissMatchDurationMinutes).toBeUndefined();
    // With a length of its own, it is proposed.
    const own = { ...input, cfg: { ...input.cfg, swissMatchDurationMinutes: 10 } };
    const step = fitProposals(own).find((p) => p.changes[0]!.step === 'swiss_bouts');
    expect(step?.sheet).toMatchObject({
      swissMatchDurationMinutes: 9,
      poolMatchDurationMinutes: 10,
    });
  });

  it("shortens a Tournament's own numbers too", () => {
    const tournaments = [{ tournamentId: 't-1', poolMatchDurationMinutes: 8, minRestMinutes: 20 }];
    const proposals = fitProposals(inputOf(70, 24, { tournaments }));
    const rowOf = (step: string) =>
      proposals.find((p) => p.changes.length === 1 && p.changes[0]!.step === step)?.sheet
        .tournaments[0];
    expect(rowOf('pool_bouts')).toMatchObject({ poolMatchDurationMinutes: 7, minRestMinutes: 20 });
    expect(rowOf('pool_rest')).toMatchObject({ poolMatchDurationMinutes: 8, minRestMinutes: 5 });
  });
});
