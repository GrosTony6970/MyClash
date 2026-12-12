import { describe, expect, it } from 'vitest';
import {
  buildCrossPoolSnakeRanking,
  buildR1SeedingPlan,
  diffR1SeedingPlan,
  parseSeed,
  seedingSourceKind,
} from './bracket-r1-seeding';
import { rankBySeed, type SeedableEntrant } from './r1-ranking';

// A size-8 seed distribution written by hand, [[1,8],[5,4],[3,6],[7,2]] (the
// generator's is [[1,8],[4,5],[2,7],[3,6]]); only the labels matter here:
// buildR1SeedingPlan must place rank K into the side labelled "seed K", NOT
// pair adjacent ranks.
const slots8 = [
  { id: 's1', position: 1, seedA: 1, seedB: 8 },
  { id: 's2', position: 2, seedA: 5, seedB: 4 },
  { id: 's3', position: 3, seedA: 3, seedB: 6 },
  { id: 's4', position: 4, seedA: 7, seedB: 2 },
];

const ranks = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ rank: i + 1, entrantId: `r${i + 1}` }));

describe('buildR1SeedingPlan', () => {
  it('places rank K into the slot side seeded K (standard distribution, not adjacent)', () => {
    const plan = buildR1SeedingPlan(ranks(8), slots8);
    expect(plan).toEqual([
      { slotId: 's1', entrantAId: 'r1', entrantBId: 'r8' },
      { slotId: 's2', entrantAId: 'r5', entrantBId: 'r4' },
      { slotId: 's3', entrantAId: 'r3', entrantBId: 'r6' },
      { slotId: 's4', entrantAId: 'r7', entrantBId: 'r2' },
    ]);
    // The two top seeds must NOT share a slot (the reported bug).
    const slotOf = (reg: string) =>
      plan.find((p) => p.entrantAId === reg || p.entrantBId === reg)!.slotId;
    expect(slotOf('r1')).not.toBe(slotOf('r2'));
  });

  it('seeds 4 pool winners into 4 distinct first-round matches (32-bracket ground truth)', () => {
    // Live regression: seed 1 vs 32 in M1, seed 2 vs 31 in M9 — ranks 1 & 2
    // (the colliding pool winners) must land in different slots.
    const plan = buildR1SeedingPlan(ranks(32), [
      { id: 'm1', position: 1, seedA: 1, seedB: 32 },
      { id: 'm2', position: 2, seedA: 16, seedB: 17 },
      { id: 'm9', position: 9, seedA: 2, seedB: 31 },
      { id: 'm13', position: 13, seedA: 3, seedB: 30 },
    ]);
    expect(plan).toEqual([
      { slotId: 'm1', entrantAId: 'r1', entrantBId: 'r32' },
      { slotId: 'm2', entrantAId: 'r16', entrantBId: 'r17' },
      { slotId: 'm9', entrantAId: 'r2', entrantBId: 'r31' },
      { slotId: 'm13', entrantAId: 'r3', entrantBId: 'r30' },
    ]);
  });

  it('seeds a play-in bracket: R0 seed slots filled, R1 winner-of feeders left null', () => {
    // 12 fighters → main bracket 8, 4 direct seeds (1-4), 4 play-in matches.
    // R0 sides are "seed N" (filled here); R1 feeder sides are "winner of R0Px"
    // (parseSeed -> null upstream), so they stay empty until the play-in
    // winners propagate via bracket-advance.
    const plan = buildR1SeedingPlan(ranks(12), [
      { id: 'r0p1', position: 1, seedA: 5, seedB: 12 },
      { id: 'r0p2', position: 2, seedA: 6, seedB: 11 },
      { id: 'r0p3', position: 3, seedA: 7, seedB: 10 },
      { id: 'r0p4', position: 4, seedA: 8, seedB: 9 },
      { id: 'r1p1', position: 1, seedA: 1, seedB: null }, // seedB = winner of R0P4
      { id: 'r1p2', position: 2, seedA: null, seedB: 4 }, // seedA = winner of R0P1
      { id: 'r1p3', position: 3, seedA: 3, seedB: null }, // seedB = winner of R0P2
      { id: 'r1p4', position: 4, seedA: null, seedB: 2 }, // seedA = winner of R0P3
    ]);
    expect(plan).toEqual([
      { slotId: 'r0p1', entrantAId: 'r5', entrantBId: 'r12' },
      { slotId: 'r0p2', entrantAId: 'r6', entrantBId: 'r11' },
      { slotId: 'r0p3', entrantAId: 'r7', entrantBId: 'r10' },
      { slotId: 'r0p4', entrantAId: 'r8', entrantBId: 'r9' },
      { slotId: 'r1p1', entrantAId: 'r1', entrantBId: null },
      { slotId: 'r1p2', entrantAId: null, entrantBId: 'r4' },
      { slotId: 'r1p3', entrantAId: 'r3', entrantBId: null },
      { slotId: 'r1p4', entrantAId: null, entrantBId: 'r2' },
    ]);
  });

  it('leaves a seed with no matching rank null (an empty side, not a bye)', () => {
    // Only 7 ranked fighters: seed 8 has no rank → that side (s1.b) stays empty.
    const plan = buildR1SeedingPlan(ranks(7), slots8);
    expect(plan[0]).toEqual({ slotId: 's1', entrantAId: 'r1', entrantBId: null });
  });

  it('treats a null-seed side (bye / play-in feeder) as empty', () => {
    const plan = buildR1SeedingPlan(ranks(4), [
      { id: 's1', position: 1, seedA: 1, seedB: null },
      { id: 's2', position: 2, seedA: null, seedB: 2 },
    ]);
    expect(plan).toEqual([
      { slotId: 's1', entrantAId: 'r1', entrantBId: null },
      { slotId: 's2', entrantAId: null, entrantBId: 'r2' },
    ]);
  });

  it('yields all-null updates when rankings are empty', () => {
    const plan = buildR1SeedingPlan([], slots8);
    expect(plan.every((p) => p.entrantAId === null && p.entrantBId === null)).toBe(true);
  });
});

describe('registration seed → Round 1 plan (ruling 1103)', () => {
  it('gives every Fighter exactly one bracket place, whatever the seeds and bibs', () => {
    // Two Fighters seeded 3, an unseeded Fighter with bib 42 in a bracket of 8, and two with
    // neither: the plan keeps one entrant per rank, so each needs a rank of its own in 1..8.
    const fighters: SeedableEntrant[] = [
      { id: 'f1', seed: 1, bibNumber: null },
      { id: 'f2', seed: 3, bibNumber: 10 },
      { id: 'f3', seed: 3, bibNumber: null },
      { id: 'f4', seed: 6, bibNumber: null },
      { id: 'f5', seed: null, bibNumber: 42 },
      { id: 'f6', seed: null, bibNumber: 2 },
      { id: 'f7', seed: null, bibNumber: null },
      { id: 'f8', seed: null, bibNumber: null },
    ];
    const slots = [
      ['s1', 'seed 1', 'seed 8'],
      ['s2', 'seed 5', 'seed 4'],
      ['s3', 'seed 3', 'seed 6'],
      ['s4', 'seed 7', 'seed 2'],
    ].map(([id, a, b], i) => ({
      id: id!,
      position: i + 1,
      seedA: parseSeed(a),
      seedB: parseSeed(b),
    }));

    const plan = buildR1SeedingPlan(rankBySeed(fighters), slots);

    const placed = plan.flatMap((p) => [p.entrantAId, p.entrantBId]);
    expect([...placed].sort()).toEqual(['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']);
    expect(plan).toEqual([
      { slotId: 's1', entrantAId: 'f1', entrantBId: 'f8' },
      { slotId: 's2', entrantAId: 'f6', entrantBId: 'f4' },
      { slotId: 's3', entrantAId: 'f3', entrantBId: 'f5' },
      { slotId: 's4', entrantAId: 'f7', entrantBId: 'f2' },
    ]);
  });
});

describe('parseSeed', () => {
  it('parses "seed N" and rejects non-seed refs', () => {
    expect(parseSeed('seed 1')).toBe(1);
    expect(parseSeed('seed 32')).toBe(32);
    expect(parseSeed('bye')).toBeNull();
    expect(parseSeed('winner of R0P1')).toBeNull();
    expect(parseSeed('seed')).toBeNull();
    expect(parseSeed('Seed 1')).toBeNull(); // case-sensitive: generator emits lowercase
    expect(parseSeed(null)).toBeNull();
    expect(parseSeed(undefined)).toBeNull();
  });
});

describe('buildCrossPoolSnakeRanking', () => {
  it('alternates pool-order and reverse-pool-order, place by place (4 Pools of 2, every place)', () => {
    const ranking = buildCrossPoolSnakeRanking([
      {
        poolId: 'P1',
        rows: [
          { rank: 1, entrantId: 'P1-1' },
          { rank: 2, entrantId: 'P1-2' },
        ],
      },
      {
        poolId: 'P2',
        rows: [
          { rank: 1, entrantId: 'P2-1' },
          { rank: 2, entrantId: 'P2-2' },
        ],
      },
      {
        poolId: 'P3',
        rows: [
          { rank: 1, entrantId: 'P3-1' },
          { rank: 2, entrantId: 'P3-2' },
        ],
      },
      {
        poolId: 'P4',
        rows: [
          { rank: 1, entrantId: 'P4-1' },
          { rank: 2, entrantId: 'P4-2' },
        ],
      },
    ]);
    // Seeded as it is in a bracket of 8, P1-1 (1) would meet P1-2 (8): the order is not the
    // seeds. The placement keeps them apart (E7, `bracket-r1-placement.test.ts`).
    expect(ranking).toEqual([
      { rank: 1, entrantId: 'P1-1' },
      { rank: 2, entrantId: 'P2-1' },
      { rank: 3, entrantId: 'P3-1' },
      { rank: 4, entrantId: 'P4-1' },
      { rank: 5, entrantId: 'P4-2' },
      { rank: 6, entrantId: 'P3-2' },
      { rank: 7, entrantId: 'P2-2' },
      { rank: 8, entrantId: 'P1-2' },
    ]);
  });

  it('skips missing rows so uneven pool sizes leave the last seed sides empty', () => {
    const ranking = buildCrossPoolSnakeRanking([
      {
        poolId: 'P1',
        rows: [
          { rank: 1, entrantId: 'P1-1' },
          { rank: 2, entrantId: 'P1-2' },
        ],
      },
      {
        poolId: 'P2',
        rows: [
          { rank: 1, entrantId: 'P2-1' },
          { rank: 2, entrantId: 'P2-2' },
        ],
      },
      { poolId: 'P3', rows: [{ rank: 1, entrantId: 'P3-1' }] }, // no #2
      {
        poolId: 'P4',
        rows: [
          { rank: 1, entrantId: 'P4-1' },
          { rank: 2, entrantId: 'P4-2' },
        ],
      },
    ]);
    // P3#2 absent → only 7 entries; ranks remain dense (1..7)
    expect(ranking).toEqual([
      { rank: 1, entrantId: 'P1-1' },
      { rank: 2, entrantId: 'P2-1' },
      { rank: 3, entrantId: 'P3-1' },
      { rank: 4, entrantId: 'P4-1' },
      { rank: 5, entrantId: 'P4-2' },
      { rank: 6, entrantId: 'P2-2' },
      { rank: 7, entrantId: 'P1-2' },
    ]);
  });

  it('Pools of one: place 1 only, so no reversal kicks in', () => {
    const ranking = buildCrossPoolSnakeRanking([
      { poolId: 'P1', rows: [{ rank: 1, entrantId: 'P1-1' }] },
      { poolId: 'P2', rows: [{ rank: 1, entrantId: 'P2-1' }] },
      { poolId: 'P3', rows: [{ rank: 1, entrantId: 'P3-1' }] },
    ]);
    expect(ranking).toEqual([
      { rank: 1, entrantId: 'P1-1' },
      { rank: 2, entrantId: 'P2-1' },
      { rank: 3, entrantId: 'P3-1' },
    ]);
  });
});

/**
 * Diff-on-read: is this bracket still holding the fighters the standings would
 * put in it? The two cases below are the ones that make the difference between
 * a useful warning and a banner organisers learn to ignore.
 */
describe('diffR1SeedingPlan', () => {
  const plan = [
    { slotId: 's1', entrantAId: 'r1', entrantBId: 'r8' },
    { slotId: 's2', entrantAId: 'r5', entrantBId: 'r4' },
  ];

  it('reports nothing when every seeded side still holds its fighter', () => {
    expect(
      diffR1SeedingPlan(plan, [
        { id: 's1', seedA: 1, seedB: 8, entrantAId: 'r1', entrantBId: 'r8' },
        { id: 's2', seedA: 5, seedB: 4, entrantAId: 'r5', entrantBId: 'r4' },
      ]),
    ).toEqual([]);
  });

  it('names the slot whose seeded fighter no longer matches the standings', () => {
    expect(
      diffR1SeedingPlan(plan, [
        { id: 's1', seedA: 1, seedB: 8, entrantAId: 'r1', entrantBId: 'r8' },
        // A reopened pool bout changed who finished 4th.
        { id: 's2', seedA: 5, seedB: 4, entrantAId: 'r5', entrantBId: 'r9' },
      ]),
    ).toEqual(['s2']);
  });

  it('SKIPS a side with no seed label, so a play-in bracket is not permanently stale', () => {
    // `buildR1SeedingPlan` writes null for a non-seed side, but a play-in
    // slot's side B is legitimately filled by advancement ("winner of R0Px").
    // Comparing it would report drift on every play-in bracket the moment its
    // first qualifier came through — the banner would never be off.
    expect(
      diffR1SeedingPlan(
        [{ slotId: 's1', entrantAId: 'r1', entrantBId: null }],
        [
          {
            id: 's1',
            seedA: 1,
            seedB: null,
            entrantAId: 'r1',
            entrantBId: 'winner-of-play-in',
          },
        ],
      ),
    ).toEqual([]);
  });

  it('reports a seeded side the plan would now empty', () => {
    // Fewer ranked fighters than bracket size: the fighter sitting there is one
    // the standings no longer place at all.
    expect(
      diffR1SeedingPlan(
        [{ slotId: 's1', entrantAId: 'r1', entrantBId: null }],
        [{ id: 's1', seedA: 1, seedB: 8, entrantAId: 'r1', entrantBId: 'r8' }],
      ),
    ).toEqual(['s1']);
  });

  it('ignores a planned slot the bracket no longer has', () => {
    expect(diffR1SeedingPlan(plan, [])).toEqual([]);
  });
});

describe('seedingSourceKind', () => {
  it('treats ONLY pool and Swiss standings as result-derived', () => {
    // The trap: `by-rating` and `random` re-order the whole draw whenever
    // anyone withdraws or a rating refreshes, so a correctly-seeded bracket
    // would diff against them and the banner would cry wolf on every roster
    // edit. They must report `static` even with pools present.
    expect(seedingSourceKind('by-rating', true)).toBe('static');
    expect(seedingSourceKind('random', true)).toBe('static');
    expect(seedingSourceKind('by-swiss-rank', false)).toBe('swiss');
    expect(seedingSourceKind('snake', true)).toBe('pool');
    expect(seedingSourceKind('by-pool-rank', true)).toBe('pool');
  });

  it('reports static when there is no pool standings source to fall back on', () => {
    // `populateBracket` sends every non-rating, non-random, non-Swiss strategy
    // down the registration-seed path when there is no pool phase — and
    // registration seed reshuffles on any withdrawal too.
    expect(seedingSourceKind('snake', false)).toBe('static');
    expect(seedingSourceKind('by-pool-rank', false)).toBe('static');
  });
});
