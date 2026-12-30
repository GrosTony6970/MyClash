import type {
  BoutDuel,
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
  /** The row's Person; null on a row whose Person was deleted, or a row the read did not find. */
  personId: string | null;
}

export interface ScorerNames {
  /** The teams with a named live member. */
  namedTeams: ReadonlySet<string>;
  /** Each member row of a team, live or stamped on a hit, by its id. */
  bySlot: ReadonlyMap<string, SlotName>;
}

/**
 * A row, with its internal key (call 15): `p:<Person>` for a member row that names a Person (a
 * person who changed number, or left and came back, has more than one row: still one person,
 * rulings 1180, 1282), the member row itself for one with no Person (force-deleted), `n<number>`
 * for a number with no named member, `none` for a hit with no Fighter recorded. Two namesakes are
 * two Persons: two rows. `slotId` is the first member row the row met: its link is read on it
 * (`fighterSlugsOf`, keyed on the member row; every row of one Person links the same page). A route
 * strips both (call 18, `scorerRowWire`).
 */
export interface KeyedScorerRow extends Omit<TeamScorerRow, 'fighterSlug'> {
  key: string;
  slotId: string | null;
}

export interface KeyedTeamScorers extends Omit<TeamScorers, 'rows'> {
  rows: KeyedScorerRow[];
}

const NONE = 'none';

/**
 * The table of `side`'s team: one row per person on the piste (her Person, so a Reserve on a
 * number and the member who held it first are two rows), one per number with no named member, one
 * for the hits with no Fighter recorded. `scored` is what the team gained on the row's Exchanges,
 * `taken` what the other team gained on them (`survivor.ts`' words), by round, then the totals.
 * Cards are in no row: `fromCards`, per round (ruling 1249); nor are the score corrections. Null for a team with no named member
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
    const named = nameOf(stamp, names);
    const key = keyOf(stamp, named);
    const row = rows.get(key) ?? newRow(key, stamp, named, sheet);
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
    fromCorrections: sheet.corrections.map((row) => ({ round: row.round, points: row[side] })),
    top: topOf(ordered),
  };
}

/** The stamped member row's name and Person; none for a stamp with no member row. */
function nameOf(stamp: Stamp, names: ScorerNames): SlotName {
  if (stamp.teamSlotId === null) return { name: null, removed: false, personId: null };
  // A stamped member row the names' read did not return reads as removed: the stamp's key keeps
  // the row from being deleted (0297), so only a force delete takes the name.
  return names.bySlot.get(stamp.teamSlotId) ?? { name: null, removed: true, personId: null };
}

function keyOf(stamp: Stamp, named: SlotName): string {
  if (named.personId !== null) return `p:${named.personId}`;
  if (stamp.teamSlotId !== null) return stamp.teamSlotId;
  return stamp.position === null ? NONE : `n${stamp.position}`;
}

/** A row with nothing yet: its number is the first one it took in the bout (ruling 1180). */
function newRow(
  key: string,
  stamp: Stamp,
  { name, removed }: SlotName,
  sheet: PricedSheet,
): KeyedScorerRow {
  const byRound: ScorerRound[] = sheet.rounds.map(({ round }) => ({ round, scored: 0, taken: 0 }));
  const slotId = stamp.teamSlotId;
  return { key, slotId, name, removed, position: stamp.position, byRound, scored: 0, taken: 0 };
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
 * A row as the wire carries it, the bout's and the team page's alike: the internal key and member
 * row stripped (call 18), the link to the member's fighter page in their place (null for a number,
 * no Fighter recorded, and no page).
 */
export function scorerRowWire<Row extends { key: string; slotId: string | null }>(
  { key: _key, slotId, ...row }: Row,
  slugs: FighterSlugs,
): Omit<Row, 'key' | 'slotId'> & { fighterSlug: string | null } {
  return { ...row, fighterSlug: slotId === null ? null : (slugs.get(slotId) ?? null) };
}

/** A team's table as the wire carries it (`scorerRowWire`). */
export function teamScorersWire(
  table: KeyedTeamScorers | null,
  slugs: FighterSlugs,
): TeamScorers | null {
  if (table === null) return null;
  return { ...table, rows: table.rows.map((row) => scorerRowWire(row, slugs)) };
}

/** The answer of `GET matches/:id/team-scorers` for one bout's sheet, and its duels if any. */
export function boutScorersOf(
  sheet: PricedSheet,
  names: ScorerNames,
  slugs: FighterSlugs,
  duels: BoutDuel[] | null,
): BoutScorers {
  return {
    rounds: sheet.rounds,
    roundsWon: sheet.roundsWon,
    red: teamScorersWire(teamScorers(sheet, 'red', names), slugs),
    blue: teamScorersWire(teamScorers(sheet, 'blue', names), slugs),
    duels,
  };
}
