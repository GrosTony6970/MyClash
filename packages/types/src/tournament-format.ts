/**
 * tournament-format.ts — a Tournament's format: its pool rounds, who goes on after each round, and
 * the ranking card (S2 part 2, `tournaments.format_json`, migration 0313).
 *
 * A Tournament with no stored format has one pool round: every Tournament made by a script, the
 * assistant or MCP stays as it was. The format is never part of the ruleset config, which is hashed
 * and frozen per bout. The words come from `@myclash/rules`, where the ranking over the rounds is
 * written in them. The Zod schema of a save is the API's (`events/tournament-format.ts`), pinned to
 * this interface: this subpath holds no Zod, so a screen can import it.
 */
import type { PoolRound, PoolTier, RankingCard, RoundCut } from '@myclash/rules/pad';

export type {
  GoOnBy,
  PhaseType,
  PoolRound,
  PoolTier,
  RankingCard,
  RoundCut,
  RoundTiers,
  WayBack,
} from '@myclash/rules/pad';

export * from './format-cards';
import { formatUses } from './format-cards';

/**
 * The phases before the bracket (S3): Pools (1 to 3 rounds), Swiss, Pools then Swiss, or none. The
 * one list: the reader below, the API's schema and Custom's options read it, in this order. The
 * database's `tournaments_format_shape` (0322) is its SQL twin, pinned card by card by the probe.
 */
export const FORMAT_STARTS = Object.freeze(['pools', 'swiss', 'pools-swiss', 'none'] as const);
export type FormatStart = (typeof FORMAT_STARTS)[number];
/** The bracket (S3): none, single or double elimination. One list, as `FORMAT_STARTS`. */
export const FORMAT_ENDINGS = Object.freeze(['none', 'single_elim', 'double_elim'] as const);
export type FormatEnding = (typeof FORMAT_ENDINGS)[number];

export interface TournamentFormat {
  start: FormatStart;
  /** 1 unless `start` is `pools`. */
  poolRounds: PoolRound;
  /** One per round but the last: `cuts[0]` is after round 1. */
  cuts: RoundCut[];
  ranking: RankingCard;
  ending: FormatEnding;
  /** What "Generate pools" starts from; null: the page's own. */
  poolSize: number | null;
  /** What "Generate bracket" starts from; null: the page's own. */
  bracketSize: number | null;
}

/**
 * The format of a Tournament that stores none (every Tournament made by a script, MCP or the
 * assistant without one): Pools, one round, then single elimination.
 */
export const DEFAULT_FORMAT: TournamentFormat = Object.freeze({
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'single_elim',
  poolSize: null,
  bracketSize: null,
}) as TournamentFormat;

const ROUNDS: readonly unknown[] = [1, 2, 3];
const CARDS: readonly unknown[] = ['last-round', 'stage-first', 'score-first'];
const WAYS: readonly unknown[] = ['overall', 'by-pool-place'];

/** Absent (a format stored before S3), or one of `known`. */
const absentOr = (value: unknown, known: readonly unknown[]) =>
  value === undefined || known.includes(value);
/** Absent, null, or a whole number. */
const sizeOrAbsent = (value: unknown) =>
  value === undefined || value === null || Number.isInteger(value);

const BACKS: readonly unknown[] = ['places', 'common', 'seats'];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** Levels as stored (S2 part 3): a Lower number or null, and a way back it knows. */
const isTiers = (tiers: unknown): boolean => {
  if (!isRecord(tiers) || !isRecord(tiers['back'])) return false;
  const { lower, back } = tiers as { lower: unknown; back: Record<string, unknown> };
  const seats = back['seats'];
  const fitsWay =
    BACKS.includes(back['way']) &&
    (back['way'] !== 'seats' || (Number.isInteger(seats) && (seats as number) >= 1));
  return (lower === null || Number.isInteger(lower)) && fitsWay;
};

const isCut = (cut: unknown): cut is RoundCut => {
  if (!isRecord(cut)) return false;
  const { goOn, by, tiers } = cut;
  const fitsTiers = tiers === undefined || tiers === null || isTiers(tiers);
  return (goOn === null || Number.isInteger(goOn)) && WAYS.includes(by) && fitsTiers;
};

/**
 * The stored value as a format. Null is `DEFAULT_FORMAT`. A value that is no format THROWS: the
 * database checks only part of it, and a reader that guessed would rank by a card nobody chose. A
 * cut stored before the levels (S2 part 2) reads `tiers: null`; a format stored before the cards
 * (S3) reads the default's start, ending and sizes. A reader of many Tournaments reads
 * `formatOrDamaged` instead, so one damaged row does not fail the rest.
 */
export function tournamentFormatOf(stored: unknown): TournamentFormat {
  const format = formatOrDamaged(stored);
  if (format === 'damaged') {
    throw new Error(`The stored Tournament format is no format: ${JSON.stringify(stored)}`);
  }
  return format;
}

/**
 * The stored value as a format, or `'damaged'` when it is no format (ruling 69): the Event list and
 * the phase pages' pickers read each Tournament with it, and only the damaged one says the fault.
 * It counts as using every phase (`storedUses`), so the lists still offer it.
 */
export function formatOrDamaged(stored: unknown): TournamentFormat | 'damaged' {
  if (stored === null || stored === undefined) return DEFAULT_FORMAT;
  const value = stored as Partial<Record<keyof TournamentFormat, unknown>>;
  const fits =
    typeof stored === 'object' &&
    ROUNDS.includes(value.poolRounds) &&
    CARDS.includes(value.ranking) &&
    Array.isArray(value.cuts) &&
    value.cuts.length === (value.poolRounds as number) - 1 &&
    value.cuts.every(isCut) &&
    absentOr(value.start, FORMAT_STARTS) &&
    absentOr(value.ending, FORMAT_ENDINGS) &&
    sizeOrAbsent(value.poolSize) &&
    sizeOrAbsent(value.bracketSize);
  if (!fits) return 'damaged';
  const format = stored as Partial<TournamentFormat> & Pick<TournamentFormat, 'cuts'>;
  return {
    ...DEFAULT_FORMAT,
    ...format,
    poolSize: format.poolSize ?? null,
    bracketSize: format.bracketSize ?? null,
    cuts: format.cuts.map((cut) => ({ ...cut, tiers: cut.tiers ?? null })),
  };
}

/** A rule of a format that a save keeps (S2 parts 2 and 3; S3). */
export type FormatRule =
  | 'tiers_need_upper'
  | 'lower_seats_fill_next'
  | 'round_three_too_many'
  | 'format_empty'
  | 'rounds_need_pools'
  | 'pool_size'
  | 'bracket_size';

/**
 * The Pool size "Generate pools" aims at when the format names none: the one default of Generate,
 * the Pools page and the programme's estimate (S4).
 */
export const POOL_TARGET_DEFAULT = 8;

/** The Pool sizes a format may start "Generate pools" from (S3): 3 to 12. */
export const POOL_SIZES = Object.freeze({ min: 3, max: 12 });
/**
 * The bracket sizes "Generate bracket" takes (a power of two, at most 128): the Bracket page offers
 * them, and a format may start the page from one of them only (S3).
 */
export const BRACKET_SIZE_CHOICES: readonly number[] = Object.freeze([4, 8, 16, 32, 64, 128]);

/** No size (the page's own), or a whole number within its bounds. */
const fitsSize = (size: number | null, { min, max }: { min: number; max: number }) =>
  size === null || (Number.isInteger(size) && size >= min && size <= max);

/** A broken rule, and the field of the save it names. */
export interface FormatIssue {
  path: Array<string | number>;
  rule: FormatRule;
}

/**
 * The most Fighters round 3 can hold: those who fought round 2. Without levels, the cut after
 * round 1; with them, the Upper level alone (places only), else Upper and Lower; null: no bound.
 */
function roundTwoFighters(first: RoundCut): number | null {
  if (first.goOn === null) return null;
  if (first.tiers === null || first.tiers.back.way === 'places') return first.goOn;
  return first.tiers.lower === null ? null : first.goOn + first.tiers.lower;
}

/**
 * The rules of a format a schema cannot say alone. One owner: the API's schema refuses a save with
 * its own sentence for each (`events/tournament-format.ts`), and the format screen names the rule
 * in the organiser's language before it saves, since a refusal's sentence is English. The team
 * rule is `teamFormatIssue`'s (`format-cards.ts`): a schema does not know the kind.
 */
export function formatIssues(format: TournamentFormat): FormatIssue[] {
  const issues: FormatIssue[] = [];
  if (format.start === 'none' && format.ending === 'none') {
    issues.push({ path: ['ending'], rule: 'format_empty' });
  }
  if (format.poolRounds > 1 && format.start !== 'pools') {
    issues.push({ path: ['poolRounds'], rule: 'rounds_need_pools' });
  }
  // A size is a rule where the format uses it: one a card without that phase kept is hidden on the
  // screen, so it cannot stand in the way of a save (the review of S3).
  const uses = formatUses(format);
  if (uses.pools && !fitsSize(format.poolSize, POOL_SIZES)) {
    issues.push({ path: ['poolSize'], rule: 'pool_size' });
  }
  const bracketSize = format.bracketSize;
  if (uses.bracket && bracketSize !== null && !BRACKET_SIZE_CHOICES.includes(bracketSize)) {
    issues.push({ path: ['bracketSize'], rule: 'bracket_size' });
  }
  return [...issues, ...cutIssues(format.cuts)];
}

/** The rules of the cuts (S2 parts 2 and 3). */
function cutIssues(cuts: readonly RoundCut[]): FormatIssue[] {
  const issues: FormatIssue[] = [];
  cuts.forEach((cut, at) => {
    if (cut.tiers && cut.goOn === null) {
      issues.push({ path: ['cuts', at, 'goOn'], rule: 'tiers_need_upper' });
    }
    const back = cut.tiers?.back;
    const next = cuts[at + 1];
    if (back?.way === 'seats' && next && (next.goOn === null || back.seats >= next.goOn)) {
      issues.push({ path: ['cuts', at, 'tiers', 'back', 'seats'], rule: 'lower_seats_fill_next' });
    }
  });
  const [first, second] = cuts;
  const bound = first ? roundTwoFighters(first) : null;
  if (bound !== null && second?.goOn != null && second.goOn > bound) {
    issues.push({ path: ['cuts', 1, 'goOn'], rule: 'round_three_too_many' });
  }
  return issues;
}

/**
 * The order of a phase in a list or an export: rounds 1 to 3, Swiss 4, bracket 5. A Pool phase with
 * no round (an archive made before 0313) is round 1. The stored `sort_order` gives a Swiss phase and
 * a bracket the same number, so it orders nothing.
 */
export function phaseOrderOf(phase: { type: string; round?: number | null }): number {
  if (phase.type === 'pool') return phase.round ?? 1;
  return phase.type === 'swiss' ? 4 : 5;
}

/** A tie at the cut after a pool round (`whoGoesOn`): `places` of `entrantIds` go on. */
export interface PoolRoundTie {
  /** The Pool the tie is in; null for a tie between Pools, or over the whole ranking. */
  poolId: string | null;
  places: number;
  entrantIds: string[];
  /** Its line (S2 part 3): the level those who win the places go into (Upper, or all of the round). */
  into: PoolTier;
  /** The part of the read whose pick it is: the draw sends one pick per part (`tiePicks`). */
  part: number;
}

/**
 * Whether a drawn round still holds who goes on now (S2 part 2): its Fighters are compared as sets
 * of names, never by time, so a round 1 reopened and ended the same says nothing.
 */
export type PoolRoundAgreement =
  { agrees: true } | { agrees: false; shouldBeIn: PoolRoundSeat[]; shouldNotBeIn: PoolRoundSeat[] };

/** A Fighter where a round puts her (S2 part 3): her level, or null in a round without levels. */
export interface PoolRoundSeat {
  entrantId: string;
  tier: PoolTier | null;
}

/** One pool round of the format, as `GET /tournaments/:id/pool-rounds` answers it. */
export interface PoolRoundState {
  round: PoolRound;
  /** Missing: no Pool yet. Prepared: its Pools and bouts have nobody in them. Drawn: named. */
  state: 'missing' | 'prepared' | 'drawn';
  /** Its Fighters once drawn; before, the number it is planned for. */
  fighters: number;
  pools: number;
  /** Bouts of the round before still to be finished; null for round 1. */
  boutsLeftBefore: number | null;
  /** The ties at the cut that wait for a pick before the draw. */
  ties: PoolRoundTie[];
  /** Null until the round is drawn. */
  agrees: PoolRoundAgreement | null;
  /** Bouts between Fighters who already met; null until the round is drawn. */
  repeatedBouts: number | null;
  /** The codes of its bouts with no time. */
  boutsWithoutTime: string[];
  /**
   * A bout of the round is running, paused or completed. Round 2's settles the ranking card (spec,
   * call 8): the format screen shows it closed.
   */
  started: boolean;
  /** Its Pools in order, as the Pools page lists a round that is prepared (spec, "Pools page"). */
  poolLines: PoolLine[];
  /** A round with levels (S2 part 3): its Upper and Lower Fighters, planned or drawn; else null. */
  tiers: { upper: number; lower: number } | null;
}

/** One Pool of a round: its seats (planned, before the draw), the piste and start of its first bout. */
export interface PoolLine {
  name: string;
  /** Its level (0320); null in a round without levels. */
  tier: PoolTier | null;
  seats: number;
  piste: string | null;
  startsAt: string | null;
}
