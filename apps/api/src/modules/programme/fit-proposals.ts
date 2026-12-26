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

/**
 * From the value after `from` to `to`, which is always the last one; none when it is there or past
 * it. One at a time: a long rest has hundreds of levels, and the first that fits ends the search.
 */
function* ladder(from: number, to: number, stride: number): Generator<number> {
  const down = to < from;
  for (let v = from; down ? v > to : v < to;) {
    v = down ? Math.max(to, v - stride) : Math.min(to, v + stride);
    yield v;
  }
}

function* levels(
  sheet: SuggestConfig,
  minutes: Iterable<number>,
  put: (value: number) => Partial<SuggestConfig>,
): Generator<Level> {
  for (const value of minutes) yield { value, sheet: { ...sheet, ...put(value) } };
}

/** The same for an hour of the day. */
function* hours(
  sheet: SuggestConfig,
  minutes: Iterable<number>,
  field: 'dayStartTime' | 'dayEndTime',
): Generator<Level> {
  for (const minute of minutes) {
    const value = clampedMinToTime(minute);
    yield { value, sheet: { ...sheet, [field]: value } };
  }
}

type Length =
  | 'poolMatchDurationMinutes'
  | 'swissMatchDurationMinutes'
  | 'eliminationMatchDurationMinutes'
  | 'finalsMatchDurationMinutes';

/** Every bout of one kind a minute shorter: the Event's number, and each Tournament's own. */
function shorterBouts(sheet: SuggestConfig, length: Length): Level[] {
  // A blank Swiss length reads the Pools', and gets shorter with them.
  const event = sheet[length];
  const rowOf = (row: TournamentLengths) => {
    const own = row[length];
    return own === undefined ? row : { ...row, [length]: shorter(own) };
  };
  const next = {
    ...sheet,
    ...(event !== undefined && { [length]: shorter(event) }),
    tournaments: sheet.tournaments.map(rowOf),
  };
  return [{ value: 1, sheet: next }];
}

/** Each step with its levels, the mildest first, in the order they are proposed (ruling 1856). */
const STEPS: ReadonlyArray<[FitStep, (sheet: SuggestConfig) => Iterable<Level>]> = [
  [
    'day_start',
    (sheet) => {
      const from = Math.max(EARLIEST_START, hhmmToMinutes(sheet.dayStartTime));
      return hours(sheet, ladder(from, EARLIEST_START, 15), 'dayStartTime');
    },
  ],
  [
    'day_end',
    (sheet) => {
      const from = Math.min(LATEST_END, hhmmToMinutes(sheet.dayEndTime));
      return hours(sheet, ladder(from, LATEST_END, 15), 'dayEndTime');
    },
  ],
  [
    'lunch',
    (sheet) => {
      const from = Math.max(SHORTEST_LUNCH, sheet.middayBreakMinutes);
      return levels(sheet, ladder(from, SHORTEST_LUNCH, 5), (middayBreakMinutes) => ({
        middayBreakMinutes,
      }));
    },
  ],
  [
    'breaks',
    (sheet) =>
      levels(sheet, ladder(sheet.breakBetweenSessionsMinutes, 0, 5), (minutes) => ({
        breakBetweenSessionsMinutes: minutes,
      })),
  ],
  [
    'pool_rest',
    (sheet) => {
      const rows = sheet.tournaments.map((row) => row.minRestMinutes ?? 0);
      const longest = Math.max(SHORTEST_POOL_REST, sheet.minRestMinutes, ...rows);
      const cut = (rest: number, value: number) => Math.min(rest, value);
      return levels(sheet, ladder(longest, SHORTEST_POOL_REST, 1), (value) => ({
        minRestMinutes: cut(sheet.minRestMinutes, value),
        tournaments: sheet.tournaments.map((row) =>
          row.minRestMinutes === undefined
            ? row
            : { ...row, minRestMinutes: cut(row.minRestMinutes, value) },
        ),
      }));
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
  const best = (of: Iterable<Level>): Level | undefined => {
    let last: Level | undefined;
    for (const level of of) {
      last = level;
      if (missing(level.sheet) === 0) break;
    }
    return last;
  };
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
