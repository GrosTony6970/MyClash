/**
 * format-cards.ts — the format cards (S3; spec
 * `docs/superpowers/archive/specs/2026-12-16-format-cards-design.md`, ADR-024): the six common
 * formats, which phase types a format runs, what each screen hides, and what a team may run. The
 * ONE owner of "what may this kind and this format run": the API's phase doors and the screens ask
 * it, and the database's `format_phase_types` (0322) is pinned to it by a probe over every card
 * (`format-cards.fixture.json`).
 *
 * The picked card is never stored: `cardOf` compares the start, the pool rounds and the ending.
 * Re-exported by `tournament-format.ts`; it imports only types from there, so the runtime import
 * goes one way.
 */
import type {
  FormatStart,
  FormatEnding,
  PoolRound,
  RoundCut,
  TournamentFormat,
} from './tournament-format';
import type { PhaseType } from '@myclash/rules/pad';

export type FormatCardId =
  | 'pools-single'
  | 'pools-double'
  | 'pools-only'
  | 'swiss-single'
  | 'bracket-only'
  | 'two-rounds-single';

export interface FormatCard {
  id: FormatCardId;
  start: FormatStart;
  poolRounds: PoolRound;
  ending: FormatEnding;
}

/** The six cards, in the order the Format step shows them (spec, "The story"). */
export const FORMAT_CARDS: readonly FormatCard[] = Object.freeze([
  { id: 'pools-single', start: 'pools', poolRounds: 1, ending: 'single_elim' },
  { id: 'pools-double', start: 'pools', poolRounds: 1, ending: 'double_elim' },
  { id: 'pools-only', start: 'pools', poolRounds: 1, ending: 'none' },
  { id: 'swiss-single', start: 'swiss', poolRounds: 1, ending: 'single_elim' },
  { id: 'bracket-only', start: 'none', poolRounds: 1, ending: 'single_elim' },
  { id: 'two-rounds-single', start: 'pools', poolRounds: 2, ending: 'single_elim' },
]);

export const FORMAT_CARD_IDS: readonly FormatCardId[] = FORMAT_CARDS.map((c) => c.id);

/** Whether a value (from a draft, a tool) names one of the six cards; Custom is none of them. */
export const isFormatCardId = (value: unknown): value is FormatCardId =>
  (FORMAT_CARD_IDS as readonly unknown[]).includes(value);

/**
 * The cards a team Tournament is offered: those a team can run (no Swiss, no double elimination);
 * the screen adds Custom for the rest (rulings 1427, 1432).
 */
export const TEAM_CARDS: readonly FormatCardId[] = [
  'pools-single',
  'pools-only',
  'bracket-only',
  'two-rounds-single',
];

/** The card a format is, or Custom: by its start, pool rounds and ending, nothing else. */
export function cardOf<F extends Pick<TournamentFormat, 'start' | 'poolRounds' | 'ending'>>(
  format: F,
): FormatCardId | 'custom' {
  const card = FORMAT_CARDS.find(
    (c) =>
      c.start === format.start && c.poolRounds === format.poolRounds && c.ending === format.ending,
  );
  return card?.id ?? 'custom';
}

const OPEN_CUT: RoundCut = { goOn: null, by: 'overall', tiers: null };

/** The format with `rounds` pool rounds: the cuts it keeps, a new one open to everyone. */
export function withRounds(format: TournamentFormat, rounds: PoolRound): TournamentFormat {
  const cuts = Array.from({ length: rounds - 1 }, (_, at) => format.cuts[at] ?? OPEN_CUT);
  return { ...format, poolRounds: rounds, cuts };
}

/** The format picked on a card: its start, rounds and ending; the ranking and sizes kept. */
export function withCard(format: TournamentFormat, id: FormatCardId): TournamentFormat {
  const card = FORMAT_CARDS.find((c) => c.id === id)!;
  return { ...withRounds(format, card.poolRounds), start: card.start, ending: card.ending };
}

/** The phase types a format runs, in the order they come. */
export function phaseTypesOf(format: TournamentFormat): PhaseType[] {
  const start: Record<FormatStart, PhaseType[]> = {
    pools: ['pool'],
    swiss: ['swiss'],
    'pools-swiss': ['pool', 'swiss'],
    none: [],
  };
  return [...start[format.start], ...(format.ending === 'none' ? [] : [format.ending])];
}

/**
 * The bracket a format builds: its ending, single when it has none (a door then refuses the bracket
 * as outside the format). One owner for the API's Generate bracket sent no type and the Bracket
 * page, which shows it in place of a type picker.
 */
export const bracketTypeOf = (format: TournamentFormat): 'single_elim' | 'double_elim' =>
  format.ending === 'double_elim' ? 'double_elim' : 'single_elim';

/**
 * Where a bracket's seeds come from when nobody said: the Swiss standings when the format has Swiss
 * rounds, else the standard order (the Pools, or the seeds). One owner for the API's Generate bracket
 * sent no strategy, an AI draft's among them, and what the Bracket page shows first.
 */
export const defaultSeedingOf = (format: TournamentFormat): 'snake' | 'by-swiss-rank' =>
  formatUses(format).swiss ? 'by-swiss-rank' : 'snake';

/** Which phases a format uses: the one answer every screen that hides reads. */
export interface FormatUses {
  pools: boolean;
  swiss: boolean;
  bracket: boolean;
  doubleElim: boolean;
}

export function formatUses(format: TournamentFormat): FormatUses {
  const types = phaseTypesOf(format);
  return {
    pools: types.includes('pool'),
    swiss: types.includes('swiss'),
    bracket: format.ending !== 'none',
    doubleElim: format.ending === 'double_elim',
  };
}

/**
 * What a stored format uses (`formatOrDamaged`): a damaged one every phase (ruling 69), so the menu
 * and the pickers still lead to its Tournament, whose pages say the fault.
 */
export const storedUses = (format: TournamentFormat | 'damaged'): FormatUses =>
  format === 'damaged'
    ? { pools: true, swiss: true, bracket: true, doubleElim: true }
    : formatUses(format);

/** The phases an Event's Tournaments use, together: its menu hides an entry none uses (S3). */
export type EventPhaseUses = Pick<FormatUses, 'pools' | 'swiss' | 'bracket'>;

/** The uses of an Event once one more Tournament's format counts: any one that uses it shows it. */
export function withFormatUses(
  event: EventPhaseUses | undefined,
  format: TournamentFormat | 'damaged',
): EventPhaseUses {
  const uses = storedUses(format);
  return {
    pools: Boolean(event?.pools) || uses.pools,
    swiss: Boolean(event?.swiss) || uses.swiss,
    bracket: Boolean(event?.bracket) || uses.bracket,
  };
}

/**
 * The field of this format a team Tournament cannot run, or null: a team runs no Swiss and no
 * double elimination (0290); it runs one to three pool rounds since 0327 (ruling 1427). The ONE
 * owner of the team rule: the API's `assertFitsKind` asks it on create and on save, and a switch to
 * team clears a format it names.
 */
export function teamFormatIssue(format: TournamentFormat): 'start' | 'ending' | null {
  if (format.start === 'swiss' || format.start === 'pools-swiss') return 'start';
  if (format.ending === 'double_elim') return 'ending';
  return null;
}
