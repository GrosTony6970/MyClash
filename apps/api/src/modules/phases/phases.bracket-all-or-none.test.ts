import { beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall, LOST, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { withStampedRules } from './match-rules.fixtures';
import { PhasesService } from './phases.service';

// A lost answer is asked for again after 1 and 3 seconds: no test sleeps.
vi.mock('../../common/pause', () => ({ pause: vi.fn(async () => undefined) }));

/**
 * Generate Bracket writes the whole bracket or nothing (ruling 1087). Marie presses it for 8 Fighters,
 * and the database is lost while the bouts are written. Before, the phase, its slots and its bouts were
 * calls of their own: a bracket was drawn on the page with no bout in it, so nothing could go on the
 * schedule, and her next press asked if she wanted to overwrite it. Now the database gets one call,
 * `generate_bracket` (0351): when it fails, no phase stands and she presses again. That the function
 * itself writes all or nothing is proved on a real database (`scripts/lib/generate-bracket-probe.mjs`).
 */
const T = 't-longsword';

// This file makes a call fail on purpose: its Database log line is not news.
beforeEach(quietFailedCalls);

const fighters: SupabaseRow[] = Array.from({ length: 8 }, (_, i) => ({
  id: `reg-${i + 1}`,
  tournament_id: T,
  status: 'registered',
}));

/** The database is lost at the bouts, whether they are a call of their own or all is one. */
function lostAtTheBouts() {
  const [tables, stamp] = withStampedRules({
    phases: { rows: [], returning: { id: 'phase-new' } },
    tournaments: { rows: [{ id: T, event_id: null, entrant_kind: 'individual' }] },
    registrations: { rows: fighters },
    bracket_slots: { rows: [], returning: (row) => ({ id: `slot-${String(row['position'])}` }) },
    matches: { rows: [] },
  });
  const supabase = mockSupabase(tables, { ...stamp, generate_bracket: () => LOST });
  failCall(supabase.from, { table: 'matches', verb: 'insert' });
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  return { supabase, service: new PhasesService(supabase as never, placement as never) };
}

describe('Generate Bracket when the database is lost at the bouts (ruling 1087)', () => {
  it('writes no phase and no slot of its own, so the next press is not refused', async () => {
    const { supabase, service } = lostAtTheBouts();

    const thrown = await service.generateBracket(T, {}).then(
      () => null,
      (cause: unknown) => cause as Error,
    );

    expect(supabase.writes.map((write) => `${write.op} ${write.table}`)).toEqual([]);
    expect(thrown?.message).toBe(lostOf('the call of generate_bracket'));
  });
});
