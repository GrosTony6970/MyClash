/**
 * The schedule board's person check (rulings 1105, 1131): one Person of the Event booked in two
 * places at once through two of her sides — two Registrations, a Registration and a team, two
 * teams; a Reserve is on her team's side too (ruling 1106). A warning, in the banner's red; it
 * never blocks, and the automatic scheduler does not read it.
 *
 * She is busy for a whole block, as her person page has it (`@myclash/schedule-core`
 * `busy-blocks.ts`, the one owner of the rule): a Pool from its first placed bout to the end of its
 * last, whoever fights them, and no earlier than the end of a Pool-phase bar it overlaps; a Swiss
 * phase likewise; a bracket, once her side lost and nothing of hers is left to fight there, until
 * the end of her last bout in it. A voided bout is no bout. A result is the bout's stored `outcome`, never its scores.
 *
 * One line per unordered pair of commitments (a block's span or one of her bouts):
 * - a pair she holds through ONE side is that entry's, said once under the entry's name (the
 *   Fighter, or the team), never per member: `sideClashes`. Two of its bouts at once are the
 *   side-key check's line (`conflict-detection.ts`); two of its blocks at once — its Pool, stretched
 *   to its bar, over its own bracket — are a block line here, like her own page (ruling 1144);
 * - a pair she holds through TWO sides is hers, under her name: `personClashes`;
 * - a block pair wins over its bouts: a bout that its own block's span covers is said by that
 *   span, so two bouts meet only inside one block, or where a span does not cover them; a block
 *   never meets its own bouts (`covers`).
 * The time is the start of the overlap, on the Event's clock.
 *
 * Derived on every render from the cards on screen, so a drag moves the spans at once. Pure: no
 * React, no fetch, no i18n — the caller passes the words.
 *
 * ── NEVER A UUID ── a person is named by the list's name, else the caller's label.
 */
import {
  blockKeyOf,
  blockSpans,
  busyBlocks,
  clashPairs,
  poolBarKey,
  type BlockPhase,
  type BlockSpan,
  type ClashItem,
  type OwnBout,
  type SpanBout,
  type TimeWindowMs,
} from '@myclash/schedule-core';
import type { SidePeople } from '@myclash/types/team-view';
import {
  conflictLabel,
  detectConflicts,
  hhmmInZone,
  namesBySide,
  type Conflict,
} from './conflict-detection';
import type { ScheduleMatch } from './schedule-types';

/** The slice of a board bout the check reads. Structural, so the board's rows satisfy it. */
export type PersonClashMatch = Pick<
  ScheduleMatch,
  | 'id'
  | 'matchNumberLabel'
  | 'roundCode'
  | 'status'
  | 'liceId'
  | 'scheduledAt'
  | 'durationMinutes'
  | 'redSideId'
  | 'blueSideId'
  | 'redFighterName'
  | 'blueFighterName'
  | 'phaseType'
  | 'phaseId'
  | 'poolId'
  | 'poolName'
  | 'poolRound'
  | 'tournamentId'
  | 'tournamentName'
  | 'outcome'
>;

/** The words a line needs, in the reader's language. */
export interface PersonClashWords {
  elimination: string;
  swiss: string;
  /** For a person the list names with a blank name, or an entry no card names. */
  unknownPerson: string;
}

/** A block's span or one of her bouts, through the side she holds it by. */
interface Commitment extends ClashItem {
  /** The place, whichever side holds it: `span:<block>` or `bout:<id>`. One line per pair. */
  key: string;
  side: string;
  label: string;
  /** Her own bouts in it: what the grid tints. */
  matchIds: string[];
}

const VOIDED = 'voided';

function phaseOf(m: PersonClashMatch): BlockPhase | null {
  if (m.phaseType === null) return null;
  return m.phaseType === 'pool' || m.phaseType === 'swiss' ? m.phaseType : 'bracket';
}

const blockOf = (m: PersonClashMatch) =>
  blockKeyOf({ poolId: m.poolId, phaseId: m.phaseId, phase: phaseOf(m) });

/** A bout on the grid (a time AND a piste, the board's own test), as a window; else null. */
function placedWindow(m: PersonClashMatch): TimeWindowMs | null {
  if (!m.scheduledAt || !m.liceId) return null;
  const startMs = Date.parse(m.scheduledAt);
  if (!Number.isFinite(startMs) || !(m.durationMinutes > 0)) return null;
  return { startMs, endMs: startMs + m.durationMinutes * 60_000 };
}

/** "Pool 1 · Longsword Open", "Elimination · Longsword Open", "Swiss · Longsword Open". */
function blockName(m: PersonClashMatch, words: PersonClashWords): string {
  const phase = phaseOf(m);
  const block = m.poolId
    ? m.poolName
    : phase === 'bracket'
      ? words.elimination
      : phase === 'swiss'
        ? words.swiss
        : null;
  return [block || conflictLabel(m), m.tournamentName].filter(Boolean).join(' · ');
}

/** Each block's span on the board, whoever fights it; a Pool stretched by its Tournament's bars. */
function boardSpans(
  matches: readonly PersonClashMatch[],
  barsByTournament: ReadonlyMap<string, readonly TimeWindowMs[]>,
): Map<string, BlockSpan> {
  const bouts: SpanBout[] = [];
  const barsByPool = new Map<string, readonly TimeWindowMs[]>();
  for (const m of matches) {
    const blockKey = blockOf(m);
    if (blockKey === undefined) continue;
    if (m.poolId && m.tournamentId) {
      barsByPool.set(m.poolId, barsByTournament.get(poolBarKey(m.tournamentId, m.poolRound)) ?? []);
    }
    const window = placedWindow(m);
    bouts.push({
      blockKey,
      poolId: m.poolId,
      status: m.status,
      startMs: window?.startMs ?? null,
      endMs: window?.endMs ?? null,
    });
  }
  return blockSpans(bouts, barsByPool);
}

/** One side's commitments: the blocks it is busy for (`busyBlocks`), then its placed bouts. */
function sideCommitments(
  side: string,
  own: readonly PersonClashMatch[],
  spans: ReadonlyMap<string, BlockSpan>,
  words: PersonClashWords,
): Commitment[] {
  const ownBouts: OwnBout[] = own.map((m) => ({
    status: m.status,
    // The side's own result: a team member's is her team's.
    outcome: m.outcome ? m.outcome[m.redSideId === side ? 'red' : 'blue'] : null,
    scheduledAt: placedWindow(m) ? m.scheduledAt : null,
    durationMinutes: m.durationMinutes,
    fallbackEndsAt: null,
    poolId: m.poolId,
    phaseId: m.phaseId,
    phase: phaseOf(m),
  }));
  const live = own.filter((m) => m.status !== VOIDED);
  const items: Commitment[] = [];
  for (const [block, span] of busyBlocks(ownBouts, spans)) {
    if (span.startMs === null || span.endMs === null) continue;
    const bouts = live.filter((m) => blockOf(m) === block);
    items.push({
      key: `span:${block}`,
      side,
      spanOf: block,
      startMs: span.startMs,
      endMs: span.endMs,
      label: blockName(bouts[0]!, words),
      matchIds: bouts.map((m) => m.id),
    });
  }
  for (const m of live) {
    const window = placedWindow(m);
    if (!window) continue;
    const blockKey = blockOf(m);
    items.push({
      key: `bout:${m.id}`,
      side,
      ...(blockKey === undefined ? {} : { blockOf: blockKey }),
      ...window,
      label: conflictLabel(m),
      matchIds: [m.id],
    });
  }
  return items;
}

/** A bout her span of its own block covers: whatever it meets, that span meets too. */
function covered(bout: Commitment, items: readonly Commitment[]): boolean {
  return items.some(
    (span) =>
      span.spanOf !== undefined &&
      span.spanOf === bout.blockOf &&
      span.startMs <= bout.startMs &&
      bout.endMs <= span.endMs,
  );
}

/** Whether a pair held through two sides gets her own line, or is said by another. */
function ownLine(a: Commitment, b: Commitment, items: readonly Commitment[]): boolean {
  if (a.side === b.side) return false;
  const aSpan = a.spanOf !== undefined;
  const bSpan = b.spanOf !== undefined;
  // One block reached through two of her sides is one place, and one bout on both sides one bout.
  if (aSpan && bSpan) return a.spanOf !== b.spanOf;
  if (aSpan) return !covered(b, items);
  if (bSpan) return !covered(a, items);
  if (a.matchIds[0] === b.matchIds[0]) return false;
  const sameBlock = a.blockOf !== undefined && a.blockOf === b.blockOf;
  return sameBlock || (!covered(a, items) && !covered(b, items));
}

/**
 * Whether a pair one side holds is a block line (ruling 1144): two of its blocks, or a block and a
 * bout of another block its own span does not cover. Two of its bouts are the side-key check's.
 */
function blockLine(a: Commitment, b: Commitment, items: readonly Commitment[]): boolean {
  const aSpan = a.spanOf !== undefined;
  const bSpan = b.spanOf !== undefined;
  if (aSpan && bSpan) return true;
  if (aSpan) return !covered(b, items);
  if (bSpan) return !covered(a, items);
  return false;
}

/** Every person with two sides or more, by Person of the Event, named once. */
function peopleOnTwoSides(
  sides: readonly SidePeople[],
  unknownPerson: string,
): Array<{ name: string; sides: string[] }> {
  const byPerson = new Map<string, { name: string; sides: string[] }>();
  for (const side of sides) {
    for (const person of side.people) {
      const held = byPerson.get(person.personId) ?? { name: '', sides: [] };
      if (!held.sides.includes(side.sideId)) held.sides.push(side.sideId);
      held.name ||= person.personName.trim();
      byPerson.set(person.personId, held);
    }
  }
  return [...byPerson.values()]
    .filter((person) => person.sides.length >= 2)
    .map((person) => ({ ...person, name: person.name || unknownPerson }));
}

interface ClashArgs {
  matches: readonly PersonClashMatch[];
  /** The Pool-phase bars as instants, by Tournament and round (`poolBarWindows`). */
  poolBars: ReadonlyMap<string, readonly TimeWindowMs[]>;
  /** Event IANA zone — every printed time is read in it. */
  tz: string;
  words: PersonClashWords;
}

/** Each side's commitments, built once per side, over the board's spans. */
function commitmentsBySide(args: ClashArgs): (side: string) => Commitment[] {
  const spans = boardSpans(args.matches, args.poolBars);
  const boutsOf = new Map<string, PersonClashMatch[]>();
  for (const m of args.matches) {
    for (const side of new Set([m.redSideId, m.blueSideId])) {
      if (side) boutsOf.set(side, [...(boutsOf.get(side) ?? []), m]);
    }
  }
  const built = new Map<string, Commitment[]>();
  return (side) => {
    const known = built.get(side);
    if (known) return known;
    const own = sideCommitments(side, boutsOf.get(side) ?? [], spans, args.words);
    built.set(side, own);
    return own;
  };
}

function lineOf(personName: string, a: Commitment, b: Commitment, tz: string): Conflict {
  return {
    matchA: a.label,
    matchB: b.label,
    matchIds: [...new Set([...a.matchIds, ...b.matchIds])],
    personName,
    time: hhmmInZone(new Date(Math.max(a.startMs, b.startMs)).toISOString(), tz),
  };
}

/**
 * A bout pair of the side-key check that a block line of a side they share already says: the two
 * bouts in two blocks, each inside its own block's span, so those two spans meet too.
 */
function saidByBlocks(
  line: Conflict,
  byId: ReadonlyMap<string, PersonClashMatch>,
  commitments: (side: string) => Commitment[],
): boolean {
  const [a, b] = line.matchIds.map((id) => byId.get(id));
  if (!a || !b || blockOf(a) === undefined || blockOf(a) === blockOf(b)) return false;
  const shared = [a.redSideId, a.blueSideId].filter(
    (side): side is string => !!side && (side === b.redSideId || side === b.blueSideId),
  );
  return shared.some((side) => {
    const items = commitments(side);
    const bout = (id: string) => items.find((c) => c.spanOf === undefined && c.matchIds[0] === id);
    const [boutA, boutB] = [bout(a.id), bout(b.id)];
    return !!boutA && !!boutB && covered(boutA, items) && covered(boutB, items);
  });
}

/**
 * One entry — a Fighter's Registration, or a team — in two places at once, one line per entry
 * under its name (ruling 1144): the side-key check's bout pairs, then its block pairs. Needs no
 * person list, so it runs while that list is out or refused. A bout pair its block line says is
 * left out: the block pair wins.
 */
export function sideClashes(args: ClashArgs): Conflict[] {
  const commitments = commitmentsBySide(args);
  const byId = new Map(args.matches.map((m) => [m.id, m]));
  const names = namesBySide(args.matches);
  const bouts = detectConflicts([...args.matches], args.tz, args.words.unknownPerson).filter(
    (line) => !saidByBlocks(line, byId, commitments),
  );
  const sides = new Set(args.matches.flatMap((m) => [m.redSideId, m.blueSideId]));
  const blocks: Conflict[] = [];
  for (const side of sides) {
    if (!side) continue;
    const items = commitments(side);
    for (const [a, b] of clashPairs(items)) {
      if (!blockLine(a, b, items)) continue;
      blocks.push(lineOf(names.get(side) ?? args.words.unknownPerson, a, b, args.tz));
    }
  }
  return [...bouts, ...blocks];
}

/** One Person of the Event in two places at once through two of her sides (see the docblock). */
export function personClashes(
  args: ClashArgs & {
    /** Every side of the Event and its people (`usePersonSides`). */
    sides: readonly SidePeople[];
  },
): Conflict[] {
  const people = peopleOnTwoSides(args.sides, args.words.unknownPerson);
  if (people.length === 0) return [];
  const commitments = commitmentsBySide(args);
  const lines: Conflict[] = [];
  for (const person of people) {
    const items = person.sides.flatMap(commitments);
    // Two of her sides in one block hold its span twice: one pair of places is one line, and
    // it tints every bout of hers either copy names (ruling 1144, no duplicate line).
    const byPlaces = new Map<string, Conflict>();
    for (const [a, b] of clashPairs(items)) {
      if (!ownLine(a, b, items)) continue;
      const places = [a.key, b.key].sort().join(' & ');
      const line = lineOf(person.name, a, b, args.tz);
      const said = byPlaces.get(places);
      if (said) said.matchIds = [...new Set([...said.matchIds, ...line.matchIds])];
      else byPlaces.set(places, line);
    }
    lines.push(...byPlaces.values());
  }
  return lines;
}
