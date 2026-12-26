import type { FitProposal, FitStep, SuggestConfig, TournamentLengths } from '@myclash/types';
import { hhmmToMinutes } from '@myclash/time';
import { clampedMinToTime } from './block-move-plan';
import { layProgramme, type LayoutInput } from './lay-programme';

/** How far a proposal goes, and no further (rulings 1857, 1858). */
const EARLIEST_START = 8 * 60;
const LATEST_END = 20 * 60;
const SHORTEST_LUNCH = 30;
const SHORTEST_POOL_REST = 5;
/** A bout loses one minute, when that is a fifth of it or less. */
const shorter = (minutes: number) => (minutes - 1 >= minutes * 0.8 ? minutes - 1 : minutes);

/** One value a step can take, and the sheet with it. */
interface Level {
  value: string | number;
  sheet: SuggestConfig;
}

/** From the value after `from` to `to`, which is always the last one; none when it is there or past it. */
function ladder(from: number, to: number, stride: number): number[] {
  const down = to < from;
  const values: number[] = [];
  for (let v = from; down ? v > to : v < to;) {
    v = down ? Math.max(to, v - stride) : Math.min(to, v + stride);
    values.push(v);
  }
  return values;
}

const numbers =
  (values: number[], put: (value: number) => Partial<SuggestConfig>) =>
  (sheet: SuggestConfig): Level[] =>
    values.map((value) => ({ value, sheet: { ...sheet, ...put(value) } }));

type Length =
  | 'poolMatchDurationMinutes'
  | 'swissMatchDurationMinutes'
  | 'eliminationMatchDurationMinutes'
  | 'finalsMatchDurationMinutes';

/** Every bout of one kind a minute shorter: the Event's number, and each Tournament's own. */
function shorterBouts(sheet: SuggestConfig, length: Length): Level[] {
  // A blank Swiss length reads the Pools'.
  const event = sheet[length] ?? sheet.poolMatchDurationMinutes;
  const rowOf = (row: TournamentLengths) => {
    const own = row[length];
    return own === undefined ? row : { ...row, [length]: shorter(own) };
  };
  const next = { ...sheet, [length]: shorter(event), tournaments: sheet.tournaments.map(rowOf) };
  return [{ value: 1, sheet: next }];
}

/** Each step with its levels, the mildest first, in the order they are proposed (ruling 1856). */
const STEPS: ReadonlyArray<[FitStep, (sheet: SuggestConfig) => Level[]]> = [
  [
    'day_start',
    (sheet) =>
      ladder(Math.max(EARLIEST_START, hhmmToMinutes(sheet.dayStartTime)), EARLIEST_START, 15).map(
        (min) => ({
          value: clampedMinToTime(min),
          sheet: { ...sheet, dayStartTime: clampedMinToTime(min) },
        }),
      ),
  ],
  [
    'day_end',
    (sheet) =>
      ladder(Math.min(LATEST_END, hhmmToMinutes(sheet.dayEndTime)), LATEST_END, 15).map((min) => ({
        value: clampedMinToTime(min),
        sheet: { ...sheet, dayEndTime: clampedMinToTime(min) },
      })),
  ],
  [
    'lunch',
    (sheet) =>
      numbers(
        ladder(Math.max(SHORTEST_LUNCH, sheet.middayBreakMinutes), SHORTEST_LUNCH, 5),
        (middayBreakMinutes) => ({ middayBreakMinutes }),
      )(sheet),
  ],
  [
    'breaks',
    (sheet) =>
      numbers(ladder(sheet.breakBetweenSessionsMinutes, 0, 5), (breakBetweenSessionsMinutes) => ({
        breakBetweenSessionsMinutes,
      }))(sheet),
  ],
  [
    'pool_rest',
    (sheet) => {
      const rows = sheet.tournaments.map((row) => row.minRestMinutes ?? 0);
      const longest = Math.max(SHORTEST_POOL_REST, sheet.minRestMinutes, ...rows);
      const cut = (rest: number, value: number) => Math.min(rest, value);
      return numbers(ladder(longest, SHORTEST_POOL_REST, 1), (value) => ({
        minRestMinutes: cut(sheet.minRestMinutes, value),
        tournaments: sheet.tournaments.map((row) =>
          row.minRestMinutes === undefined
            ? row
            : { ...row, minRestMinutes: cut(row.minRestMinutes, value) },
        ),
      }))(sheet);
    },
  ],
  ['pool_bouts', (sheet) => shorterBouts(sheet, 'poolMatchDurationMinutes')],
  ['swiss_bouts', (sheet) => shorterBouts(sheet, 'swissMatchDurationMinutes')],
  ['elimination_bouts', (sheet) => shorterBouts(sheet, 'eliminationMatchDurationMinutes')],
  ['finals_bouts', (sheet) => shorterBouts(sheet, 'finalsMatchDurationMinutes')],
];

/**
 * The ways to make the programme fit in the Event's days. Each one is the planner run again with one
 * number changed, so what it gives is what the planner would really do. It goes as far as it must to
 * fit, else as far as it may. When none is enough alone, the last one takes them together, in order,
 * until all of it fits. None changes the format, the pistes or the days. Pure.
 */
export function fitProposals(input: LayoutInput): FitProposal[] {
  const missing = (cfg: SuggestConfig) =>
    layProgramme({ ...input, cfg }).over.reduce((sum, part) => sum + part.minutes, 0);
  const now = missing(input.cfg);
  if (now === 0) return [];

  /** The mildest level that fits, else the strongest. */
  const best = (levels: Level[]) =>
    levels.find((level) => missing(level.sheet) === 0) ?? levels.at(-1);
  const proposal = (changes: FitProposal['changes'], sheet: SuggestConfig): FitProposal => {
    const left = missing(sheet);
    return { changes, sheet, gives: now - left, enough: left === 0 };
  };

  const alone = STEPS.flatMap(([step, levelsOf]) => {
    const level = best(levelsOf(input.cfg));
    return level ? [proposal([{ step, value: level.value }], level.sheet)] : [];
  }).filter((one) => one.gives > 0);
  if (alone.some((one) => one.enough)) return alone;

  let sheet = input.cfg;
  const changes: FitProposal['changes'] = [];
  for (const [step, levelsOf] of STEPS) {
    const level = best(levelsOf(sheet));
    // A step that gives nothing here is left out, as it is on its own.
    if (!level || missing(level.sheet) >= missing(sheet)) continue;
    sheet = level.sheet;
    changes.push({ step, value: level.value });
    if (missing(sheet) === 0) return [...alone, proposal(changes, sheet)];
  }
  return alone;
}
