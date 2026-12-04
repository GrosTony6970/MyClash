import type {
  BoutScorers,
  ScorerRound,
  TeamScorerRow,
  TeamScorers,
  TopScorer,
} from '@myclash/types/public-team';
import type { FighterSlugs } from '../teams/team-member-links';
import type { PricedSheet, Stamp } from './priced-sheets';

/**
 * "Who scored" for one team of a bout (slice 4 plan, calls 7, 15, 16; rulings 723, 1180, 1183, 1249,
 * 1282, 1299). Pure: the sheet and the names are read by the caller.
 */

/** A member's name, as the names' read gives it (`scorerNamesOf`). */
export interface SlotName {
  name: string | null;
  removed: boolean;
}

export interface ScorerNames {
  /** The teams with a named live member. */
  namedTeams: ReadonlySet<string>;
  /** Each member row of a team, live or stamped on a hit, by its id. */
  bySlot: ReadonlyMap<string, SlotName>;
}

/**
 * A row, with its internal key (call 15): the stamp's member row, `n<number>` for a number with no
 * named member, `none` for a hit with no Fighter recorded. A route strips it (call 18), and puts
 * the row's link in its place (`fighterSlugsOf`, keyed on the member row).
 */
export interface KeyedScorerRow extends Omit<TeamScorerRow, 'fighterSlug'> {
  key: string;
}

export interface KeyedTeamScorers extends Omit<TeamScorers, 'rows'> {
  rows: KeyedScorerRow[];
}

const NONE = 'none';

/**
 * The table of `side`'s team: one row per person on the piste (her member row, so a Reserve on a
 * number and the member who held it first are two rows), one per number with no named member, one
 * for the hits with no Fighter recorded. `scored` is what the team gained on the row's Exchanges,
 * `taken` what the other team gained on them (`survivor.ts`' words), by round, then the totals.
 * Cards are in no row: `fromCards`, per round (ruling 1249). Null for a team with no named member
 * and no hit stamped with a member (ruling 723).
 */
export function teamScorers(
  sheet: PricedSheet,
  side: 'red' | 'blue',
  names: ScorerNames,
): KeyedTeamScorers | null {
  const other = side === 'red' ? 'blue' : 'red';
  const teamId = side === 'red' ? sheet.redTeamId : sheet.blueTeamId;
  const stampOf = (hit: PricedSheet['hits'][number]) =>
    side === 'red' ? hit.redStamp : hit.blueStamp;
  const stampsAMember = sheet.hits.some((hit) => stampOf(hit).teamSlotId !== null);
  if (!names.namedTeams.has(teamId) && !stampsAMember) return null;

  const rows = new Map<string, KeyedScorerRow>();
  for (const hit of sheet.hits) {
    const stamp = stampOf(hit);
    const key = keyOf(stamp);
    const row = rows.get(key) ?? newRow(key, stamp, names, sheet);
    rows.set(key, row);
    const inRound = row.byRound.find((entry) => entry.round === hit.round)!;
    inRound.scored += hit[side];
    inRound.taken += hit[other];
    row.scored += hit[side];
    row.taken += hit[other];
  }
  const ordered = [...rows.values()].sort(byNumber);
  return {
    rows: ordered,
    fromCards: sheet.cards.map((card) => ({ round: card.round, points: card[side] })),
    top: topOf(ordered),
  };
}

function keyOf(stamp: Stamp): string {
  if (stamp.teamSlotId !== null) return stamp.teamSlotId;
  return stamp.position === null ? NONE : `n${stamp.position}`;
}

/** A row with nothing yet: its number is the first one it took in the bout (ruling 1180). */
function newRow(key: string, stamp: Stamp, names: ScorerNames, sheet: PricedSheet): KeyedScorerRow {
  // A stamped member row the names' read did not return reads as removed: the stamp's key keeps
  // the row from being deleted (0297), so only a force delete takes the name.
  const named =
    stamp.teamSlotId === null
      ? { name: null, removed: false }
      : (names.bySlot.get(stamp.teamSlotId) ?? { name: null, removed: true });
  const byRound: ScorerRound[] = sheet.rounds.map(({ round }) => ({ round, scored: 0, taken: 0 }));
  return { key, ...named, position: stamp.position, byRound, scored: 0, taken: 0 };
}

/** A keyed row as the order and the top scorer read it: a bout's, or the team page's totals. */
type RankedRow = Pick<KeyedScorerRow, 'key' | 'name' | 'position' | 'scored'>;

/** By number, in the order each first scored (a stable sort); no Fighter recorded last. */
export function byNumber(a: RankedRow, b: RankedRow): number {
  if (a.key === NONE || b.key === NONE) return Number(a.key === NONE) - Number(b.key === NONE);
  return (a.position ?? Infinity) - (b.position ?? Infinity);
}

/**
 * The best scorer among the rows that name a person, over the totals: never a number with no name,
 * never no Fighter recorded. Two tied: both names; three or more: the count. None at 0.
 */
export function topOf(rows: readonly RankedRow[]): TopScorer | null {
  const named = rows.filter((row): row is RankedRow & { name: string } => row.name !== null);
  const scored = Math.max(0, ...named.map((row) => row.scored));
  if (scored === 0) return null;
  const best = named.filter((row) => row.scored === scored);
  return best.length <= 2
    ? { scored, names: best.map((row) => row.name) }
    : { scored, tied: best.length };
}

/**
 * A team's table as the wire carries it: the internal key stripped (call 18), each row's link to
 * its member's fighter page in its place (null for a number, no Fighter recorded, and no page).
 */
export function teamScorersWire(
  table: KeyedTeamScorers | null,
  slugs: FighterSlugs,
): TeamScorers | null {
  if (table === null) return null;
  const rows = table.rows.map(({ key, ...row }) => ({
    ...row,
    fighterSlug: slugs.get(key) ?? null,
  }));
  return { ...table, rows };
}

/** The answer of `GET matches/:id/team-scorers` for one bout's sheet. */
export function boutScorersOf(
  sheet: PricedSheet,
  names: ScorerNames,
  slugs: FighterSlugs,
): BoutScorers {
  return {
    rounds: sheet.rounds,
    roundsWon: sheet.roundsWon,
    red: teamScorersWire(teamScorers(sheet, 'red', names), slugs),
    blue: teamScorersWire(teamScorers(sheet, 'blue', names), slugs),
  };
}
