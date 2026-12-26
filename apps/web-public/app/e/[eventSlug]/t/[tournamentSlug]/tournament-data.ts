/**
 * Shared tournament-data contract + pure helpers for the tournament view.
 *
 * Lifted out of the public `(tournament)/page.tsx` (an async server component) so the
 * personal-space in-app tournament page — a client component — can reuse the
 * exact same `TournamentData` shape, `derivePodium`, and `colorTokenToHex`
 * without importing the server page. The public page imports from here too, so
 * the two surfaces never drift. No `'use client'`, no async, no server-only
 * APIs — safe in both contexts.
 */

import type { PodiumData } from '@myclash/ui';
import type { BracketSlotWire } from '@myclash/types/bracket-side';
import type { PoolStandingsRow, StandingsCut } from '@myclash/types/pool-standings';
import type { PoolTier } from '@myclash/types/tournament-format';
import { extractBronzeMatch, resolveMatchWinner, type RulesChangeNotice } from '@myclash/types';
import type { PoolMember, PoolReferee } from './PoolsCompositionView';

/** One row of a Pool's standings: a Fighter or a team (its chip's data, as the API sends it). */
export interface StandingRow extends Pick<PoolStandingsRow, 'colour' | 'logoUrl' | 'outStatus'> {
  /** The entrant's side key: a Registration id, or a team id in a team Tournament's Pools. */
  entrantId: string;
  /** The Fighter's name, or the team's. */
  fighterName: string;
  clubName: string | null;
  wins: number;
  losses: number;
  draws: number;
  pointsFor: number;
  pointsAgainst: number;
  doubles: number;
  score: number;
  seed: number;
}

export interface Pool {
  id: string;
  name: string;
  /** The pool round the Pool is in (0313). */
  round: number;
  /** Its level in a round with levels (S2 part 3); null or absent otherwise. */
  tier?: PoolTier | null;
  members: PoolMember[];
  referees: PoolReferee[];
  standings: StandingRow[];
  liceName?: string | null;
  liceColorHex?: string | null;
  startAt?: string | null;
}

/**
 * One bracket slot, as the public bracket read declares it (`getPublishedBracket`): each side
 * keyed by `sideKey` and typed (kind, name, a team's colour), the recorded winner by
 * `winnerSideId` — authoritative over the scores, since a forfeit can award the lower score.
 */
export type BracketSlot = BracketSlotWire;

export interface Tournament {
  id: string;
  name: string;
  weapon: string | null;
  rulesetCode: string;
  /** Human ruleset name (e.g. "TF_v1"); falls back to the raw code. */
  rulesetLabel?: string;
  status: string;
  color?: string | null;
  /** The organiser's configured fighter-side colour tokens. Distinct from
   *  `color` above, which is the tournament's own identity colour. */
  sideColors?: { red: string; blue: string } | null;
  /** Every audited change of the scoring rules, newest first; empty when there was none. The
   *  API always sends the list (a failed read of it is logged and sent empty). */
  rulesetRepins: RulesChangeNotice[];
  /** Fighters or teams (`tournaments.entrant_kind`): what the pages name the entrants, even in a
   *  Pool that seats nobody yet. The API always sends it. */
  entrantKind: 'individual' | 'team';
}

export interface TournamentData {
  tournament: Tournament;
  pools: Pool[];
  bracketSlots: BracketSlot[];
  bracketSize: number;
  /** The entrants seated in the bracket: each one on any side of any of its slots (rulings 1390,
   *  1400). Empty before a fill or a hand placement, and with no bracket. The API always sends
   *  it. */
  seatedEntrantIds: string[];
  mainBracketSize?: number;
  byeCount?: number;
  byeSeedCount?: number;
  playInMatchCount?: number;
  hasPlayInRound?: boolean;
  bracketRounds: number;
  /**
   * The phase that decides this tournament. Absent on legacy payloads →
   * single-elim.
   *
   * `'swiss'` is not a bracket shape — it is the absence of one, and it appears
   * here only when the tournament has a Swiss phase and NO elimination phase.
   * It must reach `computeFinalRanking`, which takes a third branch for it;
   * letting it fall through to the single-elim default would rank a Swiss field
   * off an empty slot tree and produce nothing.
   */
  phaseType?: TournamentPhaseType;
  wbRounds?: number | null;
  lbRounds?: number | null;
  secondChanceTarget?: 'gold' | 'bronze' | null;
  bronzeMatch?: boolean | null;
  repechageEntryRound?: number | null;
  /** Present when the tournament has a Swiss phase. Drives the Swiss tab. */
  swissPhaseId?: string | null;
  swissRoundCount?: number;
  swissRoundsCompleted?: number;
  /** The organiser froze the standings, so the podium is decided. */
  swissFinalized?: boolean;
}

export type TournamentPhaseType = 'single_elim' | 'double_elim' | 'swiss';

/**
 * The bracket-shaped subset of `phaseType`, for components that draw a bracket.
 *
 * `BracketLive` feeds `BracketView.bracketConfig` in @myclash/ui, and a Swiss
 * tournament has no slots for it to draw — so it is narrowed HERE, once, rather
 * than widening a UI-package type for a value that can never reach it.
 */
export function bracketPhaseType(
  phaseType?: TournamentPhaseType,
): 'single_elim' | 'double_elim' | undefined {
  return phaseType === 'swiss' ? undefined : phaseType;
}

/** The bracket shape needed to read a double-elim podium. */
export interface PodiumShape {
  // Widened with the payload: harmless here, since this only ever tests for
  // double-elim and returns undefined for an empty slot list anyway.
  phaseType?: TournamentPhaseType;
  wbRounds?: number | null;
  lbRounds?: number | null;
  /** Bronze mode has no grand final — the winners-bracket final takes the title. */
  secondChanceTarget?: 'gold' | 'bronze' | null;
  bronzeMatch?: boolean | null;
}

// This was the correct implementation while three other copies drifted; it is
// now the shared one in @myclash/types, which says the same thing.
function winnerSide(s: BracketSlot | null): 'red' | 'blue' | null {
  if (!s) return null;
  return resolveMatchWinner({
    status: s.status,
    winnerSideId: s.winnerSideId,
    redSideId: s.redSideId,
    blueSideId: s.blueSideId,
  });
}

/**
 * A podium place: the name, a team's colour (a Fighter's is null, so no chip is drawn), and its
 * side key, by which a team's name finds its page.
 */
function podiumPlace(s: BracketSlot, side: 'red' | 'blue') {
  const name = side === 'red' ? s.redFighterName : s.blueFighterName;
  const colour = (side === 'red' ? s.red : s.blue)?.colour ?? null;
  const sideId = side === 'red' ? s.redSideId : s.blueSideId;
  return name ? { fighterName: name, colour, sideId } : null;
}

function winnerName(s: BracketSlot | null) {
  const side = winnerSide(s);
  return side ? podiumPlace(s!, side) : null;
}

function loserName(s: BracketSlot | null) {
  const side = winnerSide(s);
  return side ? podiumPlace(s!, side === 'red' ? 'blue' : 'red') : null;
}

/** Which slots decide each podium place, and how to read them. */
interface PodiumSlots {
  final: BracketSlot | null;
  bronze: BracketSlot | null;
  fourthSlot: BracketSlot | null;
  /** True when 3rd/4th are the WINNER/loser of one match rather than the
   *  LOSERS of two consecutive rounds. */
  bronzeIsMatch: boolean;
}

/**
 * Locate the deciding slots for each podium model.
 *
 * Single-elim: position 1 at maxRound is the final, position 2 (when present)
 * the bronze match, found by `extractBronzeMatch`.
 *
 * Double-elim, GOLD: gold/silver come from the last PLAYED grand final — the
 * reset slot exists whenever the option is on but is only played when the
 * losers-bracket entrant wins, so reading maxRound blindly would show an
 * undecided podium forever. Nobody plays for bronze: 3rd is whoever lost the
 * losers-bracket final, 4th the LB semi's loser.
 *
 * Double-elim, BRONZE: there is no grand final at all. Gold/silver come from
 * the WINNERS-bracket final, and the repechage's last round IS a bronze match
 * — so it reads like single-elim's, winner 3rd and loser 4th.
 */
function podiumSlots(bracketSlots: BracketSlot[], shape?: PodiumShape): PodiumSlots {
  const at = (round: number, position = 1) =>
    bracketSlots.find((s) => s.round === round && s.position === position) ?? null;

  if (shape?.phaseType !== 'double_elim') {
    const maxRound = bracketSlots.reduce((m, s) => Math.max(m, s.round), 0);
    return {
      final: at(maxRound, 1),
      bronze: extractBronzeMatch(bracketSlots, 'single_elim').bronze,
      fourthSlot: null,
      bronzeIsMatch: true,
    };
  }

  const wbRounds = shape.wbRounds ?? 0;
  const lbRounds = shape.lbRounds ?? 0;

  if (shape.secondChanceTarget === 'bronze') {
    return {
      final: at(wbRounds),
      // With no bronze match the last repechage round leaves TWO survivors who
      // are separated by pool score — a tiebreak this function has no scores
      // for. The Final ranking tab is the authority there; the podium summary
      // shows gold/silver only rather than guessing.
      bronze: shape.bronzeMatch === false ? null : at(wbRounds + lbRounds),
      fourthSlot: null,
      bronzeIsMatch: true,
    };
  }

  const gfRound = wbRounds + lbRounds + 1;
  const reset = at(gfRound + 1);
  return {
    final: reset && reset.status === 'completed' ? reset : at(gfRound),
    bronze: at(gfRound - 1),
    fourthSlot: at(gfRound - 2),
    bronzeIsMatch: false,
  };
}

/** Gold/silver/bronze/4th from bracketSlots. */
export function derivePodium(
  bracketSlots: BracketSlot[],
  shape?: PodiumShape,
): PodiumData | undefined {
  if (bracketSlots.length === 0) return undefined;
  const { final, bronze, fourthSlot, bronzeIsMatch } = podiumSlots(bracketSlots, shape);
  if (!final && !bronze) return undefined;

  return {
    gold: winnerName(final),
    silver: loserName(final),
    // A bronze MATCH gives 3rd to its winner; classical double-elim instead
    // reads the LOSERS of two consecutive losers-bracket rounds.
    bronze: bronzeIsMatch ? winnerName(bronze) : loserName(bronze),
    fourth: bronzeIsMatch ? loserName(bronze) : loserName(fourthSlot),
  };
}

/**
 * How many entrants the Pools seat. Whether they are teams is the Tournament's own
 * `entrantKind`, never guessed from the seats: a Pool that seats nobody has none to look at.
 */
export function poolEntrantCount(pools: Pool[]): number {
  // Each entrant once: a Fighter of round 2 sits in round 1 too (S2 part 2), and the sum over the
  // Pools said 64 for 40. A Pool read with no seats counts its standings rows, as before.
  const seated = new Set<string>();
  let unseated = 0;
  for (const pool of pools) {
    if (!pool.members) unseated += pool.standings.length;
    else for (const member of pool.members) seated.add(member.sideId);
  }
  return seated.size + unseated;
}

/**
 * "N teams" or "N fighters", singular or plural. `t()` has no plurals, so the key pair is chosen
 * here: English takes the singular for 1, French for 0 and 1.
 */
export function entrantCountLabel(
  t: (key: string, values?: Record<string, string | number>) => string,
  locale: string,
  count: number,
  teams: boolean,
): string {
  const singular = count === 1 || (locale === 'fr' && count === 0);
  if (teams) {
    return singular
      ? t('publicApp.tournament.teamCountSingular', { count })
      : t('publicApp.tournament.teamCountPlural', { count });
  }
  return singular
    ? t('publicApp.tournament.fighterCountSingular', { count })
    : t('publicApp.tournament.fighterCountPlural', { count });
}

/** Tournament brand colour token → hex for the legacy stripe/title paint. */
export function colorTokenToHex(token: string | null | undefined): string {
  switch (token) {
    case 'red':
      return '#ef4444';
    case 'orange':
      return '#f97316';
    case 'amber':
      return '#f59e0b';
    case 'yellow':
      return '#eab308';
    case 'green':
      return '#22c55e';
    case 'teal':
      return '#14b8a6';
    case 'blue':
      return '#3b82f6';
    case 'violet':
      return '#8b5cf6';
    case 'purple':
      return '#a855f7';
    case 'pink':
      return '#ec4899';
    case 'gold':
      return '#facc15';
    case 'silver':
      return '#cbd5e1';
    case 'bronze':
      return '#d97706';
    default:
      return '#64748b';
  }
}

// ── Pool standings (live) ────────────────────────────────────────────────────

export interface ApiPoolStandings {
  pools?: Array<{
    poolId: string;
    poolName: string;
    round?: number;
    /** Its level in a round with levels (0320). */
    tier?: 'upper' | 'lower';
    rows: PoolStandingsRow[];
  }>;
  /** The line under who goes on (S2 part 2), of the round a reader sees; none with one round. */
  cut?: StandingsCut | null;
}

export interface OverallColumn {
  key: string;
  label: string;
  type: 'number' | 'string';
  sortDesc?: boolean;
  /** Fixed decimal places for display (e.g. 2 for the ratio score → "4.00"). */
  decimals?: number;
}

/** `pool-standings?mode=overall`: one table with every entrant. */
export interface OverallStandings {
  rulesetCode: string;
  rulesetVersion: string;
  /** Human ruleset name + display score formula, for the derivation panel. */
  ruleset?: { label: string; scoreFormula: string | null; contentFingerprint?: string | null };
  columns: OverallColumn[];
  rows: PoolStandingsRow[];
  /** The line under who goes on (S2 part 2); none with one round. */
  cut?: StandingsCut | null;
}

function statNum(stats: Record<string, number | string>, key: string): number {
  const v = stats[key];
  return typeof v === 'number' ? v : Number(v ?? 0) || 0;
}

/**
 * Adapt the API's ruleset-driven row to the fixed-field shape StandingsTable
 * renders. The Overall table sidesteps this by rendering `row.stats[column.key]`
 * generically; the per-pool table predates that and wants named fields.
 *
 * `seed` has no equivalent on the API row and is unused by the table — it is
 * only in the type. Kept at 0 rather than faked.
 */
export function toStandingRow(row: PoolStandingsRow): StandingRow {
  return {
    entrantId: row.entrantId,
    fighterName: row.displayName,
    colour: row.colour,
    logoUrl: row.logoUrl,
    outStatus: row.outStatus,
    clubName: row.club?.name ?? null,
    wins: statNum(row.stats, 'W'),
    losses: statNum(row.stats, 'L'),
    draws: statNum(row.stats, 'D'),
    pointsFor: statNum(row.stats, 'ptsScored'),
    pointsAgainst: statNum(row.stats, 'ptsConceded'),
    doubles: statNum(row.stats, 'doubles'),
    score: statNum(row.stats, 'score'),
    seed: 0,
  };
}
