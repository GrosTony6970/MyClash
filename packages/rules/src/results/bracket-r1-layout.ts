// Where each seed meets the draw (ruling 1392, 1399): the layout the placement by Pool place
// scores, read from a bracket's round-0 and round-1 slots.

/**
 * Parse the seed integer from a bracket slot source ref. The bracket generator
 * (packages/rulesets single-elim/double-elim) labels seeded R1 sides as
 * "seed N" (single space). Byes and play-in feeders ("winner of R0Px") return
 * null so those sides stay empty.
 */
export function parseSeed(ref: string | null | undefined): number | null {
  if (!ref) return null;
  const m = /^seed (\d+)$/.exec(ref);
  return m ? Number(m[1]) : null;
}

export type DrawHalf = 'top' | 'bottom';

/**
 * Where each seed meets the draw, read from a bracket's round-0 and round-1
 * slots. `halfOf`: the half of the draw a seed sits in (empty when round 1 has
 * a single slot: no halves). `opponentOf`: a seed's first-round opponent, only
 * where both sides of a slot are seeds. A seed facing a play-in winner or a
 * bye has no first-round opponent. `playInOf`: a direct seed facing a play-in
 * winner, and the two seeds of that play-in (ruling 1399); a play-in whose two
 * sides are not both seeds adds nothing (the generators always seed both sides of a play-in).
 */
export interface SeedLayout {
  halfOf: ReadonlyMap<number, DrawHalf>;
  opponentOf: ReadonlyMap<number, number>;
  playInOf: ReadonlyMap<number, readonly [number, number]>;
}

/** The fields of a bracket slot the layout reads (`bracket_slots`' own). */
export interface SeedLayoutSlot {
  round: number;
  position: number;
  sourceARef: string | null;
  sourceBRef: string | null;
}

/** A round-1 side fed by play-in n (single elimination, or double's `WBR0P`). */
const PLAY_IN_REF = /^winner of (?:WB)?R0P(\d+)$/;

/**
 * An R1 slot at position ≤ R1-slot-count / 2 is the top half; an R0 slot
 * takes the half of the R1 slot its winner feeds. Only rounds 0 and 1 are
 * read: a losers bracket starts at a later round.
 */
export function seedLayoutOf(slots: readonly SeedLayoutSlot[]): SeedLayout {
  const roundOne = slots.filter((slot) => slot.round === 1);
  const halfOf = new Map<number, DrawHalf>();
  const opponentOf = new Map<number, number>();
  const playInHalf = new Map<number, DrawHalf>();
  const directOf = new Map<number, number>();
  const playInOf = new Map<number, readonly [number, number]>();
  for (const slot of roundOne) {
    pairSeeds(slot, opponentOf);
    facePlayIn(slot, directOf);
    if (roundOne.length < 2) continue;
    const half: DrawHalf = slot.position <= roundOne.length / 2 ? 'top' : 'bottom';
    for (const ref of [slot.sourceARef, slot.sourceBRef]) {
      const seed = parseSeed(ref);
      if (seed !== null) halfOf.set(seed, half);
      const playIn = PLAY_IN_REF.exec(ref ?? '');
      if (playIn) playInHalf.set(Number(playIn[1]), half);
    }
  }
  for (const slot of slots.filter((s) => s.round === 0)) {
    pairSeeds(slot, opponentOf);
    const direct = directOf.get(slot.position);
    const a = parseSeed(slot.sourceARef);
    const b = parseSeed(slot.sourceBRef);
    if (direct !== undefined && a !== null && b !== null) playInOf.set(direct, [a, b]);
    const half = playInHalf.get(slot.position);
    if (half === undefined) continue;
    for (const seed of [a, b]) if (seed !== null) halfOf.set(seed, half);
  }
  return { halfOf, opponentOf, playInOf };
}

function pairSeeds(slot: SeedLayoutSlot, opponentOf: Map<number, number>): void {
  const a = parseSeed(slot.sourceARef);
  const b = parseSeed(slot.sourceBRef);
  if (a === null || b === null) return;
  opponentOf.set(a, b);
  opponentOf.set(b, a);
}

/** A round-1 slot of a seed v `winner of R0Pn`: play-in n's winner meets that seed. */
function facePlayIn(slot: SeedLayoutSlot, directOf: Map<number, number>): void {
  const sides = [slot.sourceARef, slot.sourceBRef] as const;
  sides.forEach((ref, i) => {
    const playIn = PLAY_IN_REF.exec(ref ?? '');
    const seed = parseSeed(sides[1 - i]);
    if (playIn && seed !== null) directOf.set(Number(playIn[1]), seed);
  });
}

/**
 * Each seed's play-in rivals (ruling 1399): a direct seed's the two seeds of
 * her play-in, and each of those two's the direct seed. The third term of the
 * placement's score counts a rival of the same Pool, once per pair.
 */
export function playInRivalsOf(layout: SeedLayout): Map<number, number[]> {
  const rivals = new Map<number, number[]>();
  const add = (seed: number, rival: number) =>
    rivals.set(seed, [...(rivals.get(seed) ?? []), rival]);
  for (const [direct, feeders] of layout.playInOf) {
    for (const feeder of feeders) {
      add(direct, feeder);
      add(feeder, direct);
    }
  }
  return rivals;
}
