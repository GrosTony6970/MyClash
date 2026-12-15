import { vi } from 'vitest';
import { singleElimBracket } from '@myclash/rules/scheduling';
import { mockSupabase, scopedTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { BracketAdvanceService } from './bracket-advance.service';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';
import {
  boutsOf,
  entrantTables,
  FIELD,
  phasesOf,
  poolRoundsFor,
  T,
  tournamentOf,
  type Setup,
} from './phases.seeding-out.fixtures';

/**
 * The world of a fill whose byes advance for real (slice 10 Call 1): `seedingWorld`'s tables, a
 * single-elimination bracket with its round-2 slots, and the real `BracketAdvanceService` in
 * place of the stand-in, over a double that shows the fill's slot writes to the reads after them
 * (`live`).
 */

type Slot = ReturnType<typeof singleElimBracket>['slots'][number];

export interface ByeSetup extends Omit<Setup, 'type' | 'slots' | 'kind'> {
  /**
   * The fighter count of an explicit-size bracket (`singleElimBracket(legacy, { bracketSize:
   * size })`): its `bye` sides hold nobody. None: the bracket of `size`, byes none.
   */
  legacy?: number;
  /** Who each round-2 slot (`r2-slot-N`) holds now; by default nobody. */
  round2?: Readonly<Record<string, { a?: string; b?: string }>>;
}

const seedOf = (ref: string): number => Number(/^seed (\d+)$/.exec(ref)?.[1]);
const ID_PREFIX = ['r0-slot', 'slot', 'r2-slot'];

/**
 * A slot of rounds 0 to 2 as a fill left it: each seed side held by `holders[seed − 1]`, a
 * round-2 side by `round2`; a `bye` or `winner of` side of rounds 0 and 1 by nobody.
 */
function slotRowOf(slot: Slot, setup: ByeSetup): SupabaseRow {
  const id = `${ID_PREFIX[slot.round]}-${slot.position}`;
  const holders = setup.stored ?? [];
  const sideOf = (ref: string, seat: 'a' | 'b') =>
    slot.round === 2 ? (setup.round2?.[id]?.[seat] ?? null) : (holders[seedOf(ref) - 1] ?? null);
  return {
    id,
    phase_id: 'bracket-1',
    round: slot.round,
    position: slot.position,
    source_a_type: slot.sourceAType,
    source_a_ref: slot.homeSource,
    source_b_type: slot.sourceBType,
    source_b_ref: slot.awaySource,
    registration_a_id: sideOf(slot.homeSource, 'a'),
    registration_b_id: sideOf(slot.awaySource, 'b'),
    team_a_id: null,
    team_b_id: null,
  };
}

/**
 * A `bracket_slots` update scoped by `id` patches the seeded row, so a later read sees what was
 * written: the double never applies a write to its seeded rows (`stampWritten`), and the real
 * `advanceByeSlots` reads the slots the fill has just written. Applied before each query.
 */
function live(db: ReturnType<typeof mockSupabase>, rows: readonly SupabaseRow[]): void {
  const query = db.from.getMockImplementation()!;
  let applied = 0;
  db.from.mockImplementation((table: string) => {
    for (const write of db.writes.slice(applied)) {
      if (write.table !== 'bracket_slots' || write.op !== 'update') continue;
      const row = rows.find((slot) => slot['id'] === scopedTo(write, 'id'));
      if (row) Object.assign(row, write.row);
    }
    applied = db.writes.length;
    return query(table);
  });
}

/** The world of one story: a fill, then its byes advanced by the real service. */
export function byeWorld(setup: ByeSetup) {
  const field = setup.field ?? FIELD;
  const generated = (
    setup.legacy === undefined
      ? singleElimBracket(setup.size)
      : singleElimBracket(setup.legacy, { bracketSize: setup.size })
  ).slots;
  const slots = generated.filter((slot) => slot.round <= 2).map((slot) => slotRowOf(slot, setup));
  // A bye has no bout; a round-2 bout is `m-r2-slot-N`, after its slot (`boutsOf` alone names it
  // `m-r2-N`): the swapped-bout story reads its writes by that id.
  const withBout = slots.filter((slot) => slot['source_b_type'] !== 'bye');
  const bouts = boutsOf(withBout, setup.running ?? [], setup.swapped ?? []).map((bout) => {
    const slotId = String(bout['bracket_slot_id']);
    return slotId.startsWith('r2-') ? { ...bout, id: `m-${slotId}` } : bout;
  });
  const db = mockSupabase(
    ...withStampedRules({
      phases: { rows: phasesOf('single_elim', setup.size, setup) },
      bracket_slots: { rows: slots },
      matches: { rows: bouts },
      ...entrantTables(setup, field),
      tournaments: { rows: [{ id: T, weapon: 'longsword', ...tournamentOf(setup) }] },
      audit_log: { rows: [] },
    }),
  );
  live(db, slots);
  const service = new PhasesService(
    db as never,
    { placeMatches: vi.fn() } as never,
    undefined,
    { assertOrgRole: vi.fn(() => Promise.resolve()) } as never,
    new BracketAdvanceService(db as never),
    poolRoundsFor(field, setup) as never,
    undefined,
  );
  return { db, service };
}
