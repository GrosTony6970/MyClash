import { bracketRoundLabel } from '@myclash/types';

/**
 * A referee's history as a tree: Event → Tournament → match-type tier → bout.
 *
 * Order (quick-win M7, operator 2026-10-14): the Event of the latest bout first, and inside an
 * Event the Tournament of the latest bout first, by the bouts' planned time (`scheduledAt`, the
 * one time the history carries); a group with no planned time at all comes last. Events used to
 * be ordered by their number of bouts, so a big Event of last year sat above yesterday's.
 */

export interface RefereeHistoryEntry {
  matchId: string;
  role: string | null;
  eventId: string | null;
  eventName: string | null;
  tournamentId: string | null;
  tournamentName: string | null;
  weapon: string | null;
  scheduledAt: string | null;
  durationMs: number;
  skillId: string | null;
  skillName: string | null;
  skillColor: string | null;
  phaseType: string | null;
  poolNumber: number | null;
  /** The pool round of a Pool bout (1 to 3); null for any other bout. */
  poolRound?: number | null;
  bracketRound: number | null;
  bracketSize: number | null;
  cards: { yellow: number; red: number; black: number };
  /** Protests faced in this match (declarant only, as cards). The private history alone has it. */
  protests: number;
  /** The tournament's configured fighter-side colour tokens. */
  sideColors: { red: string; blue: string } | null;
  coReferees: {
    personId: string;
    name: string | null;
    skillId: string | null;
    skillName: string | null;
    skillColor: string | null;
  }[];
  redFighterName: string | null;
  blueFighterName: string | null;
  redScore: number | null;
  blueScore: number | null;
  /** A series of duels' duels won, and whether the bout's own copy runs one (slice 6, call 37). */
  redRoundWins?: number | null;
  blueRoundWins?: number | null;
  duels?: boolean;
  winner: 'red' | 'blue' | null;
}

/** A refereed match's type/tier, used both to group the history tree and to
 *  detect finals / pool-vs-bracket in the stat panel. Pool matches sort first,
 *  then play-ins, then bracket rounds in chronological order (earlier round =
 *  more fighters remaining). A Pool bout of pool round 2 or 3 has its own tier
 *  (`pool-2`, `pool-3`); `buildRefereeTree` calls round 1 `pool-1` beside them. */
export function roundTier(entry: RefereeHistoryEntry): { key: string; order: number } {
  if (entry.poolNumber != null || entry.phaseType === 'pool') {
    const round = entry.poolRound ?? 1;
    return round > 1
      ? { key: `pool-${round}`, order: (round - 1) / 10 }
      : { key: 'pool', order: 0 };
  }
  if (entry.bracketRound === 0) return { key: 'playin', order: 1 };
  if (entry.bracketRound != null) {
    const code = bracketRoundLabel(entry.bracketRound, entry.bracketSize) || 'other';
    return { key: code, order: 10 + entry.bracketRound };
  }
  return { key: 'other', order: 999 };
}

const POOL_ROUND_TIER = /^pool-(\d)$/;

/** A Pool tier: one pool round's (`pool-1` to `pool-3`), or a Tournament's only one (`pool`). */
export function isPoolTier(key: string): boolean {
  return key === 'pool' || POOL_ROUND_TIER.test(key);
}

/** The pool round a tier key names, for its label; null for `pool` and every other tier. */
export function poolRoundOfTier(key: string): number | null {
  const found = POOL_ROUND_TIER.exec(key);
  return found ? Number(found[1]) : null;
}

/** Beside a tier of round 2 or 3, the Tournament's round 1 tier is called `pool-1`. */
function withRoundOne(tiers: Map<string, TierGroup>): Map<string, TierGroup> {
  const one = tiers.get('pool');
  if (!one || ![...tiers.keys()].some((key) => poolRoundOfTier(key) !== null)) return tiers;
  return new Map(
    [...tiers].map(([key, tier]) =>
      key === 'pool' ? ['pool-1', { ...one, key: 'pool-1' }] : [key, tier],
    ),
  );
}

/** Stable per-event / per-tournament key (falls back to the name when an id is
 *  somehow missing, so grouping never collapses two distinct events). */
export function eventKey(entry: RefereeHistoryEntry): string {
  return entry.eventId ?? `name:${entry.eventName ?? 'unknown'}`;
}
export function tournamentKey(entry: RefereeHistoryEntry): string {
  return entry.tournamentId ?? `name:${entry.tournamentName ?? 'unknown'}`;
}

/** The stat panel's scope: every bout for 'global', else the bouts of one Event (by `eventKey`). */
export function scopeHistory(history: RefereeHistoryEntry[], scope: string): RefereeHistoryEntry[] {
  return scope === 'global' ? history : history.filter((entry) => eventKey(entry) === scope);
}

/** Protests faced across these bouts. A Match the referee held two roles on is in the history
 *  twice and counts once, as its cards do. */
export function protestsFaced(entries: RefereeHistoryEntry[]): number {
  const byMatch = new Map(entries.map((entry) => [entry.matchId, entry.protests]));
  return [...byMatch.values()].reduce((sum, count) => sum + count, 0);
}

interface SkillRef {
  id: string;
  name: string;
  color: string;
}
interface CoRefereeChipData {
  personId: string;
  name: string | null;
  skillName: string | null;
  skillColor: string | null;
}
export interface RefereeMatchRow {
  matchId: string;
  /** The tournament's configured side colour tokens, so each line paints in
   *  the organiser's palette rather than a fixed red/blue. */
  sideColors: { red: string; blue: string } | null;
  redFighterName: string | null;
  blueFighterName: string | null;
  /** Final score per side; null means unresolved, which renders as "-" rather
   *  than a 0 that would read as a genuine shutout. */
  redScore: number | null;
  blueScore: number | null;
  /** A duel bout's duels won and its flag: the line prints `boardOf` (slice 6, call 37). */
  redRoundWins?: number | null;
  blueRoundWins?: number | null;
  duels?: boolean;
  /** Winning side, from the match's recorded winner — null on a draw or an
   *  undecided match. Never inferred from the scores (forfeits invert them). */
  winner: 'red' | 'blue' | null;
  /** The viewer's own role for this match (null when unresolved). */
  viewerRole: SkillRef | null;
  coReferees: CoRefereeChipData[];
}
export interface TierGroup {
  key: string;
  order: number;
  matchIds: Set<string>;
  skills: Map<string, SkillRef>;
  matches: Map<string, RefereeMatchRow>;
}
export interface TournamentGroup {
  id: string;
  name: string;
  matchIds: Set<string>;
  /** The planned time of its latest bout, in ms; null when no bout has one. */
  latestAt: number | null;
  tiers: Map<string, TierGroup>;
}
export interface EventGroup {
  id: string;
  name: string;
  matchIds: Set<string>;
  /** The planned time of its latest bout, in ms; null when no bout has one. */
  latestAt: number | null;
  tournaments: Map<string, TournamentGroup>;
}

function later(current: number | null, scheduledAt: string | null): number | null {
  const at = scheduledAt ? Date.parse(scheduledAt) : Number.NaN;
  if (Number.isNaN(at)) return current;
  return current === null ? at : Math.max(current, at);
}

/** Latest first; a group with no planned time last; a tie keeps the bigger group first. */
function latestFirst(
  a: { latestAt: number | null; matchIds: Set<string> },
  b: { latestAt: number | null; matchIds: Set<string> },
): number {
  if (a.latestAt !== b.latestAt) {
    if (a.latestAt === null) return 1;
    if (b.latestAt === null) return -1;
    return b.latestAt - a.latestAt;
  }
  return b.matchIds.size - a.matchIds.size;
}

function matchRowOf(entry: RefereeHistoryEntry, viewerRole: SkillRef | null): RefereeMatchRow {
  return {
    matchId: entry.matchId,
    sideColors: entry.sideColors ?? null,
    redFighterName: entry.redFighterName,
    blueFighterName: entry.blueFighterName,
    redScore: entry.redScore,
    blueScore: entry.blueScore,
    redRoundWins: entry.redRoundWins,
    blueRoundWins: entry.blueRoundWins,
    duels: entry.duels,
    winner: entry.winner,
    viewerRole,
    coReferees: (entry.coReferees ?? []).map((coRef) => ({
      personId: coRef.personId,
      name: coRef.name,
      skillName: coRef.skillName,
      skillColor: coRef.skillColor,
    })),
  };
}

function addToTier(tournament: TournamentGroup, entry: RefereeHistoryEntry): void {
  const tier = roundTier(entry);
  const tierGroup =
    tournament.tiers.get(tier.key) ??
    ({
      key: tier.key,
      order: tier.order,
      matchIds: new Set(),
      skills: new Map(),
      matches: new Map(),
    } satisfies TierGroup);
  tierGroup.matchIds.add(entry.matchId);
  const viewerRole: SkillRef | null =
    entry.skillId && entry.skillName && entry.skillColor
      ? { id: entry.skillId, name: entry.skillName, color: entry.skillColor }
      : null;
  if (viewerRole) tierGroup.skills.set(viewerRole.id, viewerRole);
  if (!tierGroup.matches.has(entry.matchId)) {
    tierGroup.matches.set(entry.matchId, matchRowOf(entry, viewerRole));
  }
  tournament.tiers.set(tier.key, tierGroup);
}

/** Group the flat history into event → tournament → match-type tiers, latest first. */
export function buildRefereeTree(history: RefereeHistoryEntry[], unknown: string): EventGroup[] {
  const events = new Map<string, EventGroup>();
  for (const entry of history) {
    const eId = eventKey(entry);
    const event =
      events.get(eId) ??
      ({
        id: eId,
        name: entry.eventName ?? unknown,
        matchIds: new Set(),
        latestAt: null,
        tournaments: new Map(),
      } satisfies EventGroup);
    event.matchIds.add(entry.matchId);
    event.latestAt = later(event.latestAt, entry.scheduledAt);

    const tId = tournamentKey(entry);
    const tournament =
      event.tournaments.get(tId) ??
      ({
        id: tId,
        name: entry.tournamentName ?? unknown,
        matchIds: new Set(),
        latestAt: null,
        tiers: new Map(),
      } satisfies TournamentGroup);
    tournament.matchIds.add(entry.matchId);
    tournament.latestAt = later(tournament.latestAt, entry.scheduledAt);

    addToTier(tournament, entry);
    event.tournaments.set(tId, tournament);
    events.set(eId, event);
  }
  return [...events.values()].sort(latestFirst).map((event) => ({
    ...event,
    tournaments: new Map(
      [...event.tournaments.entries()]
        .sort(([, a], [, b]) => latestFirst(a, b))
        .map(([id, tournament]) => [id, { ...tournament, tiers: withRoundOne(tournament.tiers) }]),
    ),
  }));
}
