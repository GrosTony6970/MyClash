import { describe, expect, it } from 'vitest';
import { doubleElimBracket, singleElimBracket } from '@myclash/rules/scheduling';
import { computeSlotPositions } from './compute-slot-positions';
import { computeBracketEdges, type BracketEdgeOptions } from './compute-bracket-edges';
import type { ConnectorEdge } from './BracketConnectors';
import type { BracketSlotData } from './types';

const PITCH = 90;

function slot(id: string, round: number, position: number): BracketSlotData {
  return {
    id,
    round,
    position,
    redFighterName: null,
    blueFighterName: null,
    redScore: 0,
    blueScore: 0,
    status: 'pending',
    matchId: null,
    redSideId: null,
    blueSideId: null,
    winnerSideId: null,
    red: null,
    blue: null,
  };
}

function byRound(slots: BracketSlotData[]): Map<number, BracketSlotData[]> {
  const m = new Map<number, BracketSlotData[]>();
  for (const s of slots) {
    const arr = m.get(s.round) ?? [];
    arr.push(s);
    m.set(s.round, arr);
  }
  for (const arr of m.values()) arr.sort((a, b) => a.position - b.position);
  return m;
}

describe('computeSlotPositions', () => {
  it('returns an empty map when no rounds are provided', () => {
    const result = computeSlotPositions(new Map(), [], [], PITCH);
    expect(result.positions.size).toBe(0);
  });

  it('lays out an 8-fighter power-of-2 bracket with parent-midpoint alignment', () => {
    // 4 QF -> 2 SF -> 1 F. QF at uniform pitch; each SF at midpoint
    // of its QF pair; F at midpoint of SF pair.
    const slots = [
      slot('qf1', 1, 1),
      slot('qf2', 1, 2),
      slot('qf3', 1, 3),
      slot('qf4', 1, 4),
      slot('sf1', 2, 1),
      slot('sf2', 2, 2),
      slot('f1', 3, 1),
    ];
    const edges: ConnectorEdge[] = [
      { from: 'qf1', to: 'sf1', kind: 'winner' },
      { from: 'qf2', to: 'sf1', kind: 'winner' },
      { from: 'qf3', to: 'sf2', kind: 'winner' },
      { from: 'qf4', to: 'sf2', kind: 'winner' },
      { from: 'sf1', to: 'f1', kind: 'winner' },
      { from: 'sf2', to: 'f1', kind: 'winner' },
    ];

    const { positions, columnHeight } = computeSlotPositions(
      byRound(slots),
      [1, 2, 3],
      edges,
      PITCH,
    );

    expect(columnHeight).toBe(4 * PITCH);
    // QF: uniform pitch at i + 0.5.
    expect(positions.get('qf1')).toBe(0.5 * PITCH);
    expect(positions.get('qf2')).toBe(1.5 * PITCH);
    expect(positions.get('qf3')).toBe(2.5 * PITCH);
    expect(positions.get('qf4')).toBe(3.5 * PITCH);
    // SF: midpoint of parent pair.
    expect(positions.get('sf1')).toBe(PITCH);
    expect(positions.get('sf2')).toBe(3 * PITCH);
    // F: midpoint of SF pair (= column center for a power-of-2 bracket).
    expect(positions.get('f1')).toBe(2 * PITCH);
  });

  it('aligns each QF at the midpoint of its parent play-in pair (14-fighter bracket)', () => {
    // 7 play-ins -> 4 QF. (PI1,PI2) -> QF1, (PI3,PI4) -> QF2,
    // (PI5,PI6) -> QF3, PI7-only -> QF4.
    const slots = [
      slot('pi1', 0, 1),
      slot('pi2', 0, 2),
      slot('pi3', 0, 3),
      slot('pi4', 0, 4),
      slot('pi5', 0, 5),
      slot('pi6', 0, 6),
      slot('pi7', 0, 7),
      slot('qf1', 1, 1),
      slot('qf2', 1, 2),
      slot('qf3', 1, 3),
      slot('qf4', 1, 4),
    ];
    const edges: ConnectorEdge[] = [
      { from: 'pi1', to: 'qf1', kind: 'winner' },
      { from: 'pi2', to: 'qf1', kind: 'winner' },
      { from: 'pi3', to: 'qf2', kind: 'winner' },
      { from: 'pi4', to: 'qf2', kind: 'winner' },
      { from: 'pi5', to: 'qf3', kind: 'winner' },
      { from: 'pi6', to: 'qf3', kind: 'winner' },
      { from: 'pi7', to: 'qf4', kind: 'winner' },
    ];

    const { positions } = computeSlotPositions(byRound(slots), [0, 1], edges, PITCH);

    // QF1 sits at midpoint(PI1=45, PI2=135) = 90.
    expect(positions.get('qf1')).toBe(PITCH);
    // QF2 at midpoint(PI3=225, PI4=315) = 270.
    expect(positions.get('qf2')).toBe(3 * PITCH);
    // QF3 at midpoint(PI5=405, PI6=495) = 450.
    expect(positions.get('qf3')).toBe(5 * PITCH);
    // QF4 has only PI7 as parent -> aligns vertically with PI7 (= 6.5 * PITCH).
    expect(positions.get('qf4')).toBe(6.5 * PITCH);
  });

  it('gives an 18-fighter play-in bracket one row per leaf (no overlap)', () => {
    // 18 → R0 = 2 play-ins, R1 = 8, R2 = 4, R3 = 2, R4 = 1.
    // Anchoring on the play-in round (an old behaviour) crushed R1's
    // 8 cards into 2×PITCH → overlap. The leaves are the 6 R1 matches
    // with no play-in and the 2 play-ins, so R1 spans 8 rows and each
    // play-in sits level with the R1 match it feeds (ref-derived edges).
    const slots = [
      slot('pi1', 0, 1),
      slot('pi2', 0, 2),
      slot('a1', 1, 1),
      slot('a2', 1, 2),
      slot('a3', 1, 3),
      slot('a4', 1, 4),
      slot('a5', 1, 5),
      slot('a6', 1, 6),
      slot('a7', 1, 7),
      slot('a8', 1, 8),
      slot('b1', 2, 1),
      slot('b2', 2, 2),
      slot('b3', 2, 3),
      slot('b4', 2, 4),
      slot('c1', 3, 1),
      slot('c2', 3, 2),
      slot('d1', 4, 1),
    ];
    const w = (from: string, to: string): ConnectorEdge => ({ from, to, kind: 'winner' });
    const edges: ConnectorEdge[] = [
      // play-ins feed two *different* R1 matches
      w('pi1', 'a1'),
      w('pi2', 'a8'),
      // R1 → R2
      w('a1', 'b1'),
      w('a2', 'b1'),
      w('a3', 'b2'),
      w('a4', 'b2'),
      w('a5', 'b3'),
      w('a6', 'b3'),
      w('a7', 'b4'),
      w('a8', 'b4'),
      // R2 → R3
      w('b1', 'c1'),
      w('b2', 'c1'),
      w('b3', 'c2'),
      w('b4', 'c2'),
      // R3 → R4
      w('c1', 'd1'),
      w('c2', 'd1'),
    ];

    const { positions, columnHeight } = computeSlotPositions(
      byRound(slots),
      [0, 1, 2, 3, 4],
      edges,
      PITCH,
    );

    // Eight leaf rows, not R0's two.
    expect(columnHeight).toBe(8 * PITCH);
    // R1: uniform pitch across the full column.
    for (let i = 0; i < 8; i++) {
      expect(positions.get(`a${i + 1}`)).toBe((i + 0.5) * PITCH);
    }
    // R2/R3/R4: clean parent midpoints.
    expect(positions.get('b1')).toBe(1 * PITCH);
    expect(positions.get('b2')).toBe(3 * PITCH);
    expect(positions.get('b3')).toBe(5 * PITCH);
    expect(positions.get('b4')).toBe(7 * PITCH);
    expect(positions.get('c1')).toBe(2 * PITCH);
    expect(positions.get('c2')).toBe(6 * PITCH);
    expect(positions.get('d1')).toBe(4 * PITCH);
    // Play-ins align to the R1 match they feed.
    expect(positions.get('pi1')).toBe(positions.get('a1'));
    expect(positions.get('pi2')).toBe(positions.get('a8'));
  });

  it('gives a round with no edges rows from the top, one pitch apart', () => {
    // No slot has an edge: no tree to follow. The Grand Final alone in its
    // lane is this case, and it stays where it always was, at the top.
    const slots = [slot('r1a', 1, 1), slot('r1b', 1, 2), slot('r2a', 2, 1), slot('r2b', 2, 2)];
    const edges: ConnectorEdge[] = [];

    const { positions, columnHeight } = computeSlotPositions(byRound(slots), [1, 2], edges, PITCH);

    expect(positions.get('r2a')).toBe(0.5 * PITCH);
    expect(positions.get('r2b')).toBe(1.5 * PITCH);
    expect(columnHeight).toBe(200);
  });

  it('ignores bronze-edge contributions when computing midpoints', () => {
    // A bronze edge from SF -> bronze match should NOT contribute
    // to the bronze match's parent-midpoint placement here (bronze
    // is laid out separately in the renderer). With no winner edge the
    // round has no tree, so it takes the top row.
    const slots = [slot('sf1', 2, 1), slot('sf2', 2, 2), slot('bronze', 3, 99)];
    const edges: ConnectorEdge[] = [
      { from: 'sf1', to: 'bronze', kind: 'bronze' },
      { from: 'sf2', to: 'bronze', kind: 'bronze' },
    ];

    const { positions } = computeSlotPositions(byRound(slots), [2, 3], edges, PITCH);

    // Counted as parents, the bronze edges would put it at the SF midpoint (PITCH).
    expect(positions.get('bronze')).toBe(0.5 * PITCH);
  });

  it('places every slot of a malformed ref loop instead of recursing forever', () => {
    // Two slots that each name the other as a parent: no root to start from.
    const slots = [slot('a', 1, 1), slot('b', 2, 1)];
    const edges: ConnectorEdge[] = [
      { from: 'a', to: 'b', kind: 'winner' },
      { from: 'b', to: 'a', kind: 'winner' },
    ];

    const { positions } = computeSlotPositions(byRound(slots), [1, 2], edges, PITCH);

    expect(positions.get('a')).toBe(0.5 * PITCH);
    expect(positions.get('b')).toBe(0.5 * PITCH);
  });
});

// ── Brackets as the generator builds them ───────────────────────────────────
//
// The cases above are hand-built. The generator numbers its play-ins by seed,
// not by where they sit in the tree, so a hand-built play-in round in tree
// order hid cards drawn on top of each other at 12-15 and 24-31 entrants.
// These build every size with the real generator and lay each lane out the
// way BracketView does.

interface GeneratedSlot {
  round: number;
  position: number;
  homeSource: string;
  awaySource: string;
  sourceAType: string;
}

function fromGenerator(g: GeneratedSlot, lane: string): BracketSlotData {
  return {
    ...slot(`${lane}R${g.round}P${g.position}`, g.round, g.position),
    source_a_ref: g.homeSource,
    source_b_ref: g.awaySource,
  };
}

/** What is wrong with one lane's layout: cards too close, a round out of order, lines that cross. */
function layoutFaults(label: string, slots: BracketSlotData[], options?: BracketEdgeOptions) {
  const lanes = byRound(slots);
  const rounds = [...lanes.keys()].sort((a, b) => a - b);
  const edges = computeBracketEdges(slots, rounds, options);
  const { positions, columnHeight } = computeSlotPositions(lanes, rounds, edges, PITCH);
  const roundOf = new Map(slots.map((s) => [s.id, s.round]));
  const y = (id: string) => positions.get(id) ?? Number.NaN;
  const faults: string[] = [];

  for (const [round, roundSlots] of lanes) {
    const ys = roundSlots.map((s) => y(s.id));
    if (ys.some((v) => !(v > 0 && v <= columnHeight)))
      faults.push(`${label} R${round}: off the column`);
    const sorted = [...ys].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++) {
      const gap = sorted[i]! - sorted[i - 1]!;
      if (gap < PITCH) faults.push(`${label} R${round}: two cards ${gap}px apart`);
    }
    // A play-in round is numbered by seed, so only the main rounds read top to bottom by position.
    if (round > 0 && ys.some((v, i) => i > 0 && v <= ys[i - 1]!)) {
      faults.push(`${label} R${round}: out of order`);
    }
  }
  for (const a of edges) {
    for (const b of edges) {
      const sameColumns =
        roundOf.get(a.from) === roundOf.get(b.from) && roundOf.get(a.to) === roundOf.get(b.to);
      if (sameColumns && (y(a.from) - y(b.from)) * (y(a.to) - y(b.to)) < 0) {
        faults.push(`${label}: line ${a.from}→${a.to} crosses ${b.from}→${b.to}`);
      }
    }
  }
  return faults;
}

describe('computeSlotPositions on generated brackets', () => {
  it('draws every single-elimination size from 2 to 64 without overlap or crossing lines', () => {
    const faults: string[] = [];
    for (let n = 2; n <= 64; n++) {
      // BracketView takes the bronze match out of the columns (extractBronzeMatch).
      const slots = singleElimBracket(n)
        .slots.filter((s) => s.sourceAType !== 'loser_of')
        .map((s) => fromGenerator(s, ''));
      faults.push(...layoutFaults(`single n=${n}`, slots));
      // A slot read with no refs: compute-bracket-edges pairs by position instead.
      const bare = slots.map((s) => ({ ...s, source_a_ref: null, source_b_ref: null }));
      faults.push(...layoutFaults(`single n=${n} no refs`, bare));
    }
    expect(faults).toEqual([]);
  });

  it('draws every double-elimination lane from 4 to 64 without overlap or crossing lines', () => {
    const variants = [
      { name: 'gold', from: 4, options: {} },
      { name: 'gold+reset', from: 4, options: { grandFinalReset: true } },
      { name: 'repechage 4', from: 4, options: { repechageEntrySize: 4 } },
      { name: 'bronze', from: 4, options: { secondChanceTarget: 'bronze' as const } },
      // The generator needs a second-chance field of 8 to play no bronze match.
      {
        name: 'bronze, no match',
        from: 8,
        options: { secondChanceTarget: 'bronze' as const, bronzeMatch: false },
      },
    ];
    const faults: string[] = [];
    let laidOut = 0;
    for (const { name, from, options } of variants) {
      for (let n = from; n <= 64; n++) {
        const b = doubleElimBracket(n, options);
        const gfRound = b.wbRounds + b.lbRounds + 1;
        // The three lanes, split as DoubleElimLayout splits them.
        const wb = b.slots.filter((s) => s.round <= b.wbRounds).map((s) => fromGenerator(s, 'WB'));
        const lb = b.slots
          .filter((s) => s.round > b.wbRounds && s.round < gfRound)
          .map((s) => fromGenerator(s, 'LB'));
        const gf = b.slots.filter((s) => s.round >= gfRound).map((s) => fromGenerator(s, 'GF'));
        const label = `double ${name} n=${n}`;
        faults.push(...layoutFaults(`${label} WB`, wb, { refPrefix: 'WB' }));
        faults.push(
          ...layoutFaults(`${label} LB`, lb, { refPrefix: 'LB', roundOffset: b.wbRounds }),
        );
        faults.push(...layoutFaults(`${label} GF`, gf));
        laidOut += 1;
      }
    }
    expect(laidOut).toBe(4 * 61 + 57);
    expect(faults).toEqual([]);
  });
});
