/**
 * block-commitments.ts — referee rule 8's blocks: when a person is busy as a Fighter (ADR-016;
 * rulings 1131, 1139).
 *
 * A Pool, a Swiss phase and a bracket are each one block (`spanIdOf`), and a fight-pool is the
 * block's span for each person in it (operator, 2026-11-23). The span is the person page's, from
 * `@myclash/schedule-core`: the hull of the block's bouts whoever fights them, a voided bout left
 * out, a Pool no earlier than the end of a programme bar it overlaps (`blockSpans`), and a bracket
 * cut once the person is out, at the end of her last bout there (`eliminationEnd`). Rule 8 takes those
 * windows, never their ids: its block ids are its own and other readers parse them
 * (`instructor-busy.ts`, `conflict-check-scope.ts`, the checker's group).
 *
 * Who is in a block: a Pool's seats (a team's: its members), and the people on each side of a bout
 * of the block that is not voided. A Swiss unit's members are its round's competitors: one counts
 * while they hold such a bout in the phase. A person whose every bout of a block is voided is not
 * in it (call 19, (d)), unless a Pool seat keeps her there: then she is in the Pool with no span.
 *
 * Pure: no I/O.
 */
import type { RefereeCommitment } from '@myclash/rulesets/scheduling/referee-checker';
import {
  blockSpans,
  eliminationEnd,
  poolBarKey,
  type BlockSpan,
  type SpanBout,
  type TimeWindowMs,
} from '@myclash/schedule-core';
import { sideKey } from '@myclash/types/side-key';
import { deriveMatchOutcome } from '../fighters/recent-matches';
import type { AssignmentBoardPool } from './assignment-board.service';
import { boutWindowMs } from './board-unit-ends';
import type { BoardAssignmentRow, BoardClock } from './event-commitments';
import { fightersOf, sidesOf, type SideFighters } from './team-fighters';
import type { WorkshopSessionCommitments } from './workshop-sessions';

export interface CommitmentInputs extends SideFighters {
  units: readonly AssignmentBoardPool[];
  clock: BoardClock;
  assignments: readonly BoardAssignmentRow[];
  sessions: readonly WorkshopSessionCommitments[];
  /**
   * The Pool-phase programme bars, keyed by Tournament and pool round (`resolvePoolBlocks`,
   * `poolBarKey`): a Pool's span
   * ends no earlier than the end of a bar it overlaps. Required, so no builder forgets them.
   */
  poolBars: ReadonlyMap<string, readonly TimeWindowMs[]>;
}

/** The data name a screen shows and a confirm stores: the Tournament and the unit's name. */
export function unitLabel(unit: Pick<AssignmentBoardPool, 'tournamentName' | 'name'>): string {
  return unit.tournamentName ? `${unit.tournamentName} · ${unit.name}` : unit.name;
}

/**
 * The group whose fighters make a unit "their own": the Pool, or the Swiss phase (operator,
 * 2026-11-23; it was the Swiss round). A bracket bout belongs to no group: a fighter out of the
 * bracket referees its later rounds as anybody does. One Swiss phase per Tournament.
 */
export function groupIdOf(unit: AssignmentBoardPool): string | null {
  if ((unit.kind ?? 'pool') === 'pool') return unit.id;
  if (unit.kind === 'swiss') return `swiss:${unit.tournamentId}`;
  return null;
}

/**
 * The block a unit's fighters are busy for: its group, or its Tournament's bracket. A bracket is a
 * span, never a group: `own_pool_span` fires while the person is still in it, `own_pool` never.
 * One elimination phase per Tournament (`generate_bracket`, 0351, refuses a second).
 */
export function spanIdOf(unit: AssignmentBoardPool): string | null {
  const group = groupIdOf(unit);
  if (group !== null) return group;
  return unit.kind === 'bracket' || unit.kind === 'finals' ? `elim:${unit.tournamentId}` : null;
}

type BoardBout = AssignmentBoardPool['matches'][number];

const isLive = (bout: BoardBout) => bout.status !== 'voided';

/**
 * A completed bout's result for one side, from the stored winner and the end reason
 * (`deriveMatchOutcome`): no winner is a draw, unless the bout ended as a double loss.
 */
function outcomeOf(bout: BoardBout, ownSide: string): 'win' | 'loss' | 'draw' {
  const redSideId = sideKey(bout.redRegistrationId, bout.redTeamId);
  const sides = {
    winnerSideId: sideKey(bout.winnerRegistrationId, bout.winnerTeamId),
    redSideId,
    blueSideId: sideKey(bout.blueRegistrationId, bout.blueTeamId),
    endReason: bout.endReason ?? null,
  };
  return deriveMatchOutcome(sides, redSideId === ownSide ? 'red' : 'blue');
}

/**
 * When a bracket ends for one fighter: once they are out, the end of their last bout there, or
 * null while they are still in. A bout the board read no result for is still to fight; a completed bout
 * their side lost put them out, a double loss too; one with no winner otherwise is a draw and
 * keeps them in. A team's member is out with their team.
 */
function outOfBracketMs(
  bouts: readonly BoardBout[],
  personId: string,
  fighters: SideFighters,
): number | null {
  const own = bouts.flatMap((bout) => {
    const side = sidesOf(bout, fighters).find((s) => s.people.includes(personId));
    if (!side) return [];
    const status = bout.status ?? 'scheduled';
    return [
      {
        status,
        outcome: status === 'completed' ? outcomeOf(bout, side.key) : null,
        scheduledAt: bout.scheduledAt,
        durationMinutes: bout.durationMinutes,
        fallbackEndsAt: null,
      },
    ];
  });
  const out = eliminationEnd(own);
  return out === null ? null : Date.parse(out);
}

/** Everyone in a block: its Pools' seats, its Swiss members still in it, its live bouts' sides. */
function blockPeople(units: readonly AssignmentBoardPool[], fighters: SideFighters): Set<string> {
  const live = units.flatMap((unit) => unit.matches).filter(isLive);
  const liveSides = new Set(live.flatMap((bout) => sidesOf(bout, fighters).map((s) => s.key)));
  const people = new Set<string>();
  for (const unit of units) {
    const members =
      (unit.kind ?? 'pool') === 'pool'
        ? unit.members
        : unit.members.filter((member) => liveSides.has(member.sideId));
    const seen = { ...unit, members, matches: unit.matches.filter(isLive) };
    for (const person of fightersOf(seen, fighters)) people.add(person);
  }
  return people;
}

/**
 * Whether the person holds bouts in the block and every one of them is voided. Only a seat keeps
 * such a person in the block (`blockPeople`): the person page shows her no span there, so rule 8
 * gives her none either, while the seat still makes the Pool her own (`own_pool` reads the group).
 */
function onlyVoidedBouts(
  bouts: readonly BoardBout[],
  personId: string,
  fighters: SideFighters,
): boolean {
  const own = bouts.filter((bout) =>
    sidesOf(bout, fighters).some((side) => side.people.includes(personId)),
  );
  return own.length > 0 && !own.some(isLive);
}

/** Each block's span by its rule-8 id, from schedule-core (`blockSpans`). */
function spansOf(
  blocks: ReadonlyMap<string, readonly AssignmentBoardPool[]>,
  poolBars: CommitmentInputs['poolBars'],
): Map<string, BlockSpan> {
  const bouts: SpanBout[] = [];
  const barsByPool = new Map<string, readonly TimeWindowMs[]>();
  for (const [blockKey, units] of blocks) {
    for (const unit of units) {
      const poolId = (unit.kind ?? 'pool') === 'pool' ? unit.id : null;
      if (poolId !== null) {
        barsByPool.set(poolId, poolBars.get(poolBarKey(unit.tournamentId, unit.poolRound)) ?? []);
      }
      for (const bout of unit.matches) {
        const window = boutWindowMs(bout);
        bouts.push({
          blockKey,
          poolId,
          status: bout.status ?? 'scheduled',
          startMs: window?.startMs ?? null,
          endMs: window?.endMs ?? null,
        });
      }
    }
  }
  return blockSpans(bouts, barsByPool);
}

const windowOf = (span: BlockSpan | undefined): TimeWindowMs | null =>
  span && span.startMs !== null && span.endMs !== null
    ? { startMs: span.startMs, endMs: span.endMs }
    : null;

/**
 * One fight-pool per person per block, over the span of every unit of the block: a Pool, a
 * Swiss phase, a bracket. A bracket ends for a person at her last bout there, once she is out.
 */
export function groupCommitments(inputs: CommitmentInputs): RefereeCommitment[] {
  const blocks = new Map<string, AssignmentBoardPool[]>();
  for (const unit of inputs.units) {
    const groupId = spanIdOf(unit);
    if (groupId === null) continue;
    blocks.set(groupId, [...(blocks.get(groupId) ?? []), unit]);
  }
  const spans = spansOf(blocks, inputs.poolBars);
  const out: RefereeCommitment[] = [];
  for (const [groupId, units] of blocks) {
    const span = windowOf(spans.get(groupId));
    const first = units[0]!;
    // A Pool is named by its own name; a Swiss phase and a bracket by their Tournament.
    const label = (first.kind ?? 'pool') === 'pool' ? unitLabel(first) : first.tournamentName;
    const bouts = units.flatMap((u) => u.matches);
    const bracket = groupId.startsWith('elim:');
    for (const personId of blockPeople(units, inputs)) {
      const outMs = bracket && span ? outOfBracketMs(bouts, personId, inputs) : null;
      const cut = span && outMs !== null ? { startMs: span.startMs, endMs: outMs } : span;
      const window = onlyVoidedBouts(bouts, personId, inputs) ? null : cut;
      out.push({ kind: 'fight-pool', personId, groupId, window, label });
    }
  }
  return out;
}
