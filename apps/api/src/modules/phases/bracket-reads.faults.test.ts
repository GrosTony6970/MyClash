import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase, supabaseChain, type SupabaseRow } from '../../common/testing/supabase-chain';
import { BracketAdvanceService } from './bracket-advance.service';
import { dependentClosure } from './bracket-dependents';
import { downstreamSlots, findDownstreamMatchIds } from './bracket-downstream';

/**
 * The bracket's reads drop no error (T15 addition 4, ruling 1162). A blip read as "no such bout",
 * "no slot", "no phase" or "nothing downstream": the advance did nothing in silence, and a Reset or
 * Reopen of a completed bracket bout went on as if nothing depended on it, leaving the next bout
 * holding the old winner. A blip is a fault now. The advance after a completion still never
 * throws: it logs the fault in our words (the pad's save is not failed by it).
 */
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed', details: '', hint: '' };

/** R1P1 (m-1, won by Ana) feeds R2P1 (m-2). */
const TABLES: Record<string, { rows: SupabaseRow[] }> = {
  matches: {
    rows: [
      {
        id: 'm-1',
        bracket_slot_id: 'slot-1',
        status: 'completed',
        winner_registration_id: 'reg-ana',
        winner_team_id: null,
        red_registration_id: 'reg-ana',
        red_team_id: null,
        blue_registration_id: 'reg-bo',
        blue_team_id: null,
      },
      {
        id: 'm-2',
        bracket_slot_id: 'slot-2',
        status: 'scheduled',
        started_at: null,
        locked_at: null,
      },
    ],
  },
  bracket_slots: {
    rows: [
      {
        id: 'slot-1',
        round: 1,
        position: 1,
        phase_id: 'phase-1',
        source_a_type: 'seed',
        source_a_ref: null,
        source_b_type: 'seed',
        source_b_ref: null,
        registration_a_id: 'reg-ana',
        registration_b_id: 'reg-bo',
        team_a_id: null,
        team_b_id: null,
      },
      {
        id: 'slot-2',
        round: 2,
        position: 1,
        phase_id: 'phase-1',
        source_a_type: 'match',
        source_a_ref: 'winner of R1P1',
        source_b_type: 'match',
        source_b_ref: 'winner of R1P2',
        registration_a_id: null,
        registration_b_id: null,
        team_a_id: null,
        team_b_id: null,
      },
    ],
  },
  phases: {
    rows: [
      {
        id: 'phase-1',
        type: 'single_elim',
        config_json: {},
        tournaments: { entrant_kind: 'individual' },
      },
    ],
  },
};

/** The seeded database, but `table`'s reads that ask for `columns` (or every read) meet a blip. */
function blipOn(table: string, columns?: string) {
  const db = mockSupabase(TABLES);
  const real = db.service.from;
  db.service.from = vi.fn((asked: string) => {
    const chain = real(asked);
    if (asked !== table) return chain;
    const { select } = chain;
    chain.select = vi.fn((wanted: string) =>
      columns === undefined || wanted === columns
        ? supabaseChain({ data: null, error: FETCH_FAILED })
        : select(wanted),
    ) as never;
    return chain;
  }) as never;
  return db;
}

/** The columns of the advance's read of the slots a result feeds. */
const FED_SLOTS =
  'id, round, position, phase_id, source_a_type, source_a_ref, source_b_type, source_b_ref, registration_a_id, registration_b_id, team_a_id, team_b_id';

describe('the bracket loaders (`bracket-downstream.ts`)', () => {
  it.each(['matches', 'bracket_slots', 'phases'])(
    'a blip on the read of %s is a fault',
    async (table) => {
      quietDatabaseLog();
      await expect(downstreamSlots(blipOn(table).service as never, 'm-1')).rejects.toEqual(
        new OwnWordsError(`the read of ${table}: no code`),
      );
    },
  );

  it('a blip on the read of the bouts fed is a fault, never "none"', async () => {
    quietDatabaseLog();
    const db = blipOn('matches', 'id');
    await expect(findDownstreamMatchIds(db.service as never, 'm-1')).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
  });

  it('a bout that is not on a bracket is still "nothing downstream"', async () => {
    const db = mockSupabase({
      ...TABLES,
      matches: { rows: [{ id: 'm-pool', bracket_slot_id: null }] },
    });
    await expect(downstreamSlots(db.service as never, 'm-pool')).resolves.toBeNull();
  });
});

describe('what depends on a bout (`dependentClosure`, a Reset or Reopen)', () => {
  it('a blip on the read of the live bouts is a fault, never "none fought"', async () => {
    quietDatabaseLog();
    const db = blipOn('matches', 'id, bracket_slot_id, status, started_at, locked_at');
    await expect(dependentClosure(db.service as never, 'm-1')).rejects.toEqual(
      new OwnWordsError('the read of matches: no code'),
    );
  });

  it('a blip on the read of the slots is a fault, never "no dependent"', async () => {
    quietDatabaseLog();
    const db = blipOn('bracket_slots', 'id, round, position, source_a_ref, source_b_ref');
    await expect(dependentClosure(db.service as never, 'm-1')).rejects.toEqual(
      new OwnWordsError('the read of bracket_slots: no code'),
    );
  });
});

describe('the advance after a completion (`BracketAdvanceService.onMatchCompleted`)', () => {
  /** The advance's own error lines. */
  function linesOf(service: BracketAdvanceService): string[] {
    const lines: string[] = [];
    (service as unknown as { logger: { error: (line: string) => void } }).logger.error = (line) =>
      void lines.push(line);
    return lines;
  }

  it('a blip on the read of the fed slots is logged in our words, and never thrown', async () => {
    quietDatabaseLog();
    const db = blipOn('bracket_slots', FED_SLOTS);
    const service = new BracketAdvanceService(db as never);
    const lines = linesOf(service);

    await expect(service.onMatchCompleted('m-1')).resolves.toBeUndefined();

    expect(lines).toEqual([
      'Bracket advance failed for match m-1: the read of bracket_slots: no code',
    ]);
    expect(db.writes).toEqual([]);
  });

  it('a failure not in our words is logged by its kind, never by its text', async () => {
    const db = mockSupabase(TABLES);
    db.service.from = vi.fn(() => {
      throw new TypeError('fetch failed: 10.0.0.7 refused anna@example.org');
    }) as never;
    const service = new BracketAdvanceService(db as never);
    const lines = linesOf(service);

    await expect(service.onMatchCompleted('m-1')).resolves.toBeUndefined();

    expect(lines).toEqual(['Bracket advance failed for match m-1: TypeError']);
  });
});
