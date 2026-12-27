/**
 * The schedule board's LIVE referee check — hard rule 8, recomputed on every card move,
 * by the one checker the server uses (ADR-016).
 *
 * The board holds every bout. `GET /events/:eventId/referee-match-assignments` hands over
 * what it cannot see: every referee duty (a Pool crew is one Pool-scoped row; a bout crew
 * one Match-scoped row per bout), what each duty's organiser already confirmed over, which
 * person each registration belongs to, and the Event's amber switches. This module turns
 * the cards into commitments and asks `checkAssignments`, the same pure function the
 * server's half calls.
 *
 * What only this half can say, and what only the server can. From the cards: a fight is a
 * bout's window; a Pool someone fights in spans its placed bouts as the person page has it
 * (`blockSpans`, ruling 1139: a voided bout left out, no earlier than the end of a Pool-phase
 * bar it overlaps; a Fighter whose every bout there is voided keeps the Pool, with no window);
 * a duty is a Pool's hull or a bout's window — so it reports own_match, fights_overlap,
 * referees_overlap, two_pistes, own_pool, own_pool_span and two_roles as the cards stand now.
 * Teaching, attending, availability, rest and the daily bout cap (ADR-019: day slots and
 * days on the Event clock) need data the board does not hold; the server's
 * half (`useRefereeCrewConflicts`, re-read after each move) reports those. So do a Swiss
 * phase's two group rules and a bracket's span until the fighter is out (operator,
 * 2026-11-23): here a Swiss or bracket bout is judged as a bout on its own (its overlaps
 * still fire). The banner says which half is which.
 *
 * A bout on the Unscheduled panel has no window: it overlaps nothing, so a clash appears
 * the instant a drag creates it and never a moment before. Refereeing one's own bout needs
 * no time and is reported either way. `scheduledAt && liceId` is the board's own test for
 * "on the grid".
 *
 * Labels are the server's shape (`Tournament · Pool`), so a reason the organiser confirmed
 * over on the server is recognised here by its code and label (ruling 135).
 *
 * Pure: no React, no fetch, no i18n. Imported by its own deep path: the scheduling barrel
 * is CommonJS and would drag the auto-assign engine into this page's bundle.
 *
 * ── NEVER A UUID ─────────────────────────────────────────────────────────────
 *
 * A person's name is resolved here — assignment name, then the registration map, then the
 * caller's label — so an organiser never reads a raw id. There is a test that says so.
 */
import {
  ANY_AVAILABILITY,
  FINE,
  checkAssignments,
  markConfirmed,
  mergeVerdicts,
  type RefereeCommitment,
  type RefereeReason,
  type RefereeSwitches,
  type RefereeTarget,
  type RefereeVerdict,
  type StoredRefereeReason,
} from '@myclash/rulesets/scheduling/referee-checker';
import {
  blockSpans,
  hullMs,
  matchWindowMs,
  onTwoPistesAtOnce,
  poolBarKey,
  type TimeWindowMs,
} from '@myclash/schedule-core';
import type { TeamMemberPerson } from '@myclash/types/team-view';
import { hhmmInZone } from './conflict-detection';

/** The slice of `ScheduleMatch` this needs. Structural, so the board's rows satisfy it. */
export interface RefereeConflictMatch {
  id: string;
  matchNumberLabel: string;
  roundCode?: string;
  /** A voided bout leaves a Fighter's Pool span. */
  status: string;
  liceId: string | null;
  scheduledAt: string | null;
  durationMinutes: number;
  /** Each side's key: a Registration, or a team; null while a side is not known yet. */
  redSideId: string | null;
  blueSideId: string | null;
  poolId: string | null;
  poolName: string | null;
  /** The Pool-phase bars are keyed by it, and by the Pool's round. */
  tournamentId: string | null;
  /** The pool round of a Pool bout (0313); absent or null reads as round 1. */
  poolRound?: number | null;
  tournamentName: string | null;
}

/** The Pool-phase bars as instants, by Tournament and round (`poolBarWindows`). */
type PoolBars = ReadonlyMap<string, readonly TimeWindowMs[]>;

/** One referee duty. Mirrors the API payload. */
export interface RefereeConflictAssignment {
  scopeType: 'pool' | 'match';
  matchId: string | null;
  poolId: string | null;
  /** `global_persons.id` — the same space the registrations below are keyed in. */
  personId: string;
  personName: string;
  role: string;
  confirmedReasons: StoredRefereeReason[];
}

/** Which global person a registration belongs to. Mirrors the API payload. */
export interface RefereeConflictRegistration {
  registrationId: string;
  personId: string;
  personName: string;
}

/** One duty the checker has something to say about, as the banner lists it. */
export interface RefereeConflictRow {
  key: string;
  personName: string;
  role: string;
  /** The Pool or bout refereed, as the board names it. */
  refereeingLabel: string;
  /** `HH:MM` on the event's clock, or '' when it has no time. */
  refereeingTime: string;
  level: RefereeVerdict['level'];
  reasons: RefereeReason[];
}

/**
 * The name of the unit a bout belongs to, in the server's shape (`block-commitments.ts`
 * `unitLabel`): the Tournament and the Pool, or the Tournament and the bout's canonical
 * code outside a Pool. A stored reason is matched by it.
 */
function unitLabel(match: RefereeConflictMatch): string {
  const name = match.poolId ? (match.poolName ?? '') : match.roundCode || match.matchNumberLabel;
  return match.tournamentName ? `${match.tournamentName} · ${name}` : name;
}

function windowOf(match: RefereeConflictMatch): TimeWindowMs | null {
  return match.scheduledAt && match.liceId
    ? matchWindowMs(match.scheduledAt, match.durationMinutes)
    : null;
}

interface BoardIndex {
  byId: Map<string, RefereeConflictMatch>;
  boutsOfPool: Map<string, RefereeConflictMatch[]>;
  /** A side key to the Global Persons who fight for it: a Fighter's one, or a team's members. */
  peopleOfSide: Map<string, string[]>;
}

function indexBoard(
  matches: readonly RefereeConflictMatch[],
  registrations: readonly RefereeConflictRegistration[],
  teamMembers: readonly TeamMemberPerson[],
): BoardIndex {
  // A side key is a Registration id or a team id, never both (`sideKey`): one map holds both.
  const peopleOfSide = new Map<string, string[]>();
  for (const r of registrations) peopleOfSide.set(r.registrationId, [r.personId]);
  for (const member of teamMembers) {
    peopleOfSide.set(member.teamId, [...(peopleOfSide.get(member.teamId) ?? []), member.personId]);
  }
  const boutsOfPool = new Map<string, RefereeConflictMatch[]>();
  for (const m of matches) {
    if (!m.poolId) continue;
    const list = boutsOfPool.get(m.poolId) ?? [];
    list.push(m);
    boutsOfPool.set(m.poolId, list);
  }
  return {
    byId: new Map(matches.map((m) => [m.id, m])),
    boutsOfPool,
    peopleOfSide,
  };
}

/** The hull of a Pool's placed bouts, voided ones too: when its crew is busy, as the server's. */
function poolWindow(bouts: readonly RefereeConflictMatch[]): TimeWindowMs | null {
  return hullMs(bouts.map(windowOf).filter((w): w is TimeWindowMs => w !== null));
}

/**
 * When a Fighter is busy in a Pool (`blockSpans`, the person page's rule and the server's): its
 * placed, non-voided bouts, whoever fights them, and no earlier than the end of a Pool-phase bar
 * of its Tournament that it overlaps. Null when nothing live is placed.
 */
function fightPoolWindow(
  poolId: string,
  bouts: readonly RefereeConflictMatch[],
  poolBars: PoolBars,
): TimeWindowMs | null {
  const named = bouts.find((b) => b.tournamentId);
  const key = named?.tournamentId ? poolBarKey(named.tournamentId, named.poolRound) : undefined;
  const bars = new Map([[poolId, (key && poolBars.get(key)) || []]]);
  const spanBouts = bouts.map((bout) => {
    const window = windowOf(bout);
    return {
      blockKey: poolId,
      poolId,
      status: bout.status,
      startMs: window?.startMs ?? null,
      endMs: window?.endMs ?? null,
    };
  });
  const span = blockSpans(spanBouts, bars).get(poolId);
  return span && span.startMs !== null && span.endMs !== null
    ? { startMs: span.startMs, endMs: span.endMs }
    : null;
}

function fightersOf(bout: RefereeConflictMatch, peopleOfSide: Map<string, string[]>): string[] {
  // A Fighter's side maps to their Person. A team's side maps to every named member, a Reserve
  // too (ruling 1106); a member with no Global Person is not in the map. A side not known yet is
  // nobody. A person on both sides of one bout counts twice, as two Fighters would.
  return [bout.redSideId, bout.blueSideId].flatMap((side) =>
    side ? (peopleOfSide.get(side) ?? []) : [],
  );
}

/** Fights and fight-pools, from the cards. */
function fightCommitments(
  matches: readonly RefereeConflictMatch[],
  index: BoardIndex,
  poolBars: PoolBars,
): RefereeCommitment[] {
  const out: RefereeCommitment[] = [];
  for (const bout of matches) {
    for (const personId of fightersOf(bout, index.peopleOfSide)) {
      out.push({
        kind: 'fight',
        personId,
        matchId: bout.id,
        groupId: bout.poolId,
        window: windowOf(bout),
        label: unitLabel(bout),
      });
    }
  }
  for (const [poolId, bouts] of index.boutsOfPool) {
    const people = new Set(bouts.flatMap((b) => fightersOf(b, index.peopleOfSide)));
    // Whose bouts there are not all voided: the others keep the Pool (own_pool), with no span.
    const live = new Set(
      bouts.filter((b) => b.status !== 'voided').flatMap((b) => fightersOf(b, index.peopleOfSide)),
    );
    const window = fightPoolWindow(poolId, bouts, poolBars);
    for (const personId of people) {
      out.push({
        kind: 'fight-pool',
        personId,
        groupId: poolId,
        window: live.has(personId) ? window : null,
        label: unitLabel(bouts[0]!),
      });
    }
  }
  return out;
}

/** Where a duty stands, from the cards; null when the board holds none of it. */
function dutyTarget(a: RefereeConflictAssignment, index: BoardIndex): RefereeTarget | null {
  // No day and no day slot: rest and the daily cap (ADR-019) are the server section's,
  // like teaching, attending and availability.
  const base = { role: a.role, tournamentId: '', day: null, slot: null };
  if (a.scopeType === 'pool' && a.poolId) {
    const bouts = index.boutsOfPool.get(a.poolId);
    if (!bouts) return null;
    return {
      ...base,
      scope: 'pool',
      unitId: a.poolId,
      poolId: a.poolId,
      groupId: a.poolId,
      matchIds: bouts.map((b) => b.id),
      window: poolWindow(bouts),
      // A voided bout is on no piste, as the server's.
      onTwoPistes: onTwoPistesAtOnce(
        bouts
          .filter((b) => b.status !== 'voided')
          .map((b) => ({ liceId: b.liceId, window: windowOf(b) })),
      ),
    };
  }
  const bout = a.matchId ? index.byId.get(a.matchId) : undefined;
  if (!bout) return null;
  return {
    ...base,
    scope: 'match',
    // A per-Pool crew is written one row per bout: its bouts are one unit, the Pool.
    unitId: bout.poolId ?? bout.id,
    poolId: bout.poolId,
    groupId: bout.poolId,
    matchIds: [bout.id],
    window: windowOf(bout),
    onTwoPistes: false,
  };
}

function labelOfTarget(target: RefereeTarget, index: BoardIndex): string {
  const first = index.byId.get(target.matchIds[0] ?? '');
  return first ? unitLabel(first) : '';
}

export function buildRefereeConflictRows(args: {
  matches: RefereeConflictMatch[];
  assignments: RefereeConflictAssignment[];
  registrations: RefereeConflictRegistration[];
  /** The named members of the Event's teams, by Global Person. */
  teamMembers: TeamMemberPerson[];
  /** Stretch a Fighter's Pool span, never a duty's (`poolBarWindows`). */
  poolBars: PoolBars;
  rules: RefereeSwitches;
  /** Event IANA zone — every printed time is read in it. */
  tz: string;
  /** Shown when neither side of the join carries a human name. */
  unknownPersonLabel: string;
}): RefereeConflictRow[] {
  // A person id has to be a real person on BOTH sides: '' would collapse every
  // unidentified referee and fighter onto one key and report a clash between strangers.
  const assignments = args.assignments.filter((a) => a.personId !== '');
  const registrations = args.registrations.filter((r) => r.personId !== '');
  const index = indexBoard(args.matches, registrations, args.teamMembers);
  const duties = assignments.flatMap((a, i) => {
    const target = dutyTarget(a, index);
    return target ? [{ id: i, assignment: a, target }] : [];
  });
  if (duties.length === 0) return [];

  const dutyCommitments: RefereeCommitment[] = duties.map(({ assignment, target }) => ({
    kind: 'referee',
    personId: assignment.personId,
    unitId: target.unitId,
    poolId: target.poolId,
    matchId: assignment.scopeType === 'match' ? assignment.matchId : null,
    role: assignment.role,
    matchIds: target.matchIds,
    slot: null,
    day: null,
    window: target.window,
    label: labelOfTarget(target, index),
  }));
  const verdicts = checkAssignments(
    duties.map(({ id, assignment, target }) => ({ id, personId: assignment.personId, target })),
    [...fightCommitments(args.matches, index, args.poolBars), ...dutyCommitments],
    () => ANY_AVAILABILITY,
    args.rules,
  );
  return rowsOf(duties, verdicts, index, args, [...registrations, ...args.teamMembers]);
}

/** One row per person, unit and role, with every reason once; silent duties left out. */
function rowsOf(
  duties: ReadonlyArray<{
    id: number;
    assignment: RefereeConflictAssignment;
    target: RefereeTarget;
  }>,
  verdicts: Map<number, RefereeVerdict>,
  index: BoardIndex,
  args: { tz: string; unknownPersonLabel: string },
  people: ReadonlyArray<{ personId: string; personName: string }>,
): RefereeConflictRow[] {
  const names = nameIndex(people);
  const rows = new Map<string, RefereeConflictRow>();
  for (const { id, assignment, target } of duties) {
    const verdict = markConfirmed(verdicts.get(id)!, assignment.confirmedReasons);
    if (verdict.reasons.length === 0) continue;
    const key = `${target.unitId}:${assignment.personId}:${assignment.role}`;
    const seen = rows.get(key);
    // The target's start (a Pool's hull starts at its earliest placed bout), as the server's.
    const start = target.window ? new Date(target.window.startMs).toISOString() : null;
    rows.set(key, {
      key,
      personName:
        assignment.personName.trim() || names.get(assignment.personId) || args.unknownPersonLabel,
      role: assignment.role,
      refereeingLabel: seen?.refereeingLabel ?? labelOfTarget(target, index),
      refereeingTime: seen?.refereeingTime ?? (start ? hhmmInZone(start, args.tz) : ''),
      ...mergeVerdicts(seen ?? FINE, verdict),
    });
  }
  return [...rows.values()];
}

/** First non-empty name per person, so a blank registration row cannot mask a populated one. */
function nameIndex(
  people: ReadonlyArray<{ personId: string; personName: string }>,
): Map<string, string> {
  const index = new Map<string, string>();
  for (const r of people) {
    const name = r.personName.trim();
    if (name && !index.has(r.personId)) index.set(r.personId, name);
  }
  return index;
}
