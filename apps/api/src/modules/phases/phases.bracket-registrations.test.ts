import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { READ_PAGE } from '../../common/postgrest-in-list';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { PhasesService } from './phases.service';
import { withStampedRules } from './match-rules.fixtures';

/**
 * The admin bracket names its Fighters by a read of their Registrations: in pieces of ids, page
 * after page by id, a refusal a fault (closing review of slice 6b, part 2 M1). A bracket of 256
 * has 256 Fighters, past what one `.in()` list may hold, as its bouts read already says.
 */

const REGISTRATIONS = 'id, persons(given_name, family_name, clubs(name))';
const names = Array.from({ length: 201 }, (_, n) => String(n + 1).padStart(3, '0'));

const slotOf = (name: string, n: number) => ({
  id: `s-${name}`,
  phase_id: 'phase-b',
  round: 1,
  position: n + 1,
  registration_a_id: `r-${name}`,
  registration_b_id: null,
  source_a_type: null,
  source_a_ref: null,
  source_b_type: null,
  source_b_ref: null,
  team_a: null,
  team_b: null,
});

const fighterOf = (name: string) => ({
  id: `r-${name}`,
  persons: { given_name: 'Ben', family_name: name, clubs: null },
});

function bracket(slots = names.map(slotOf), fighters = names.map(fighterOf)) {
  const supabase = mockSupabase(
    ...withStampedRules({
      phases: {
        rows: [
          { id: 'phase-b', tournament_id: 'tournament-1', type: 'single_elim', config_json: {} },
        ],
      },
      tournaments: {
        rows: [
          {
            id: 'tournament-1',
            event_id: null,
            entrant_kind: 'individual',
            weapon: null,
            ruleset_code: 'TF_v1',
            ruleset_version: '1.1.0',
          },
        ],
      },
      bracket_slots: { rows: slots },
      matches: { rows: [] },
      registrations: { rows: fighters },
    }),
  );
  const placement = { placeMatches: vi.fn(() => Promise.resolve()) };
  const hemaRatings = { resolveWeightedRatings: vi.fn(() => Promise.resolve(new Map())) };
  const service = new PhasesService(supabase as never, placement as never, hemaRatings as never);
  return { service, supabase };
}

describe('getTournamentBracket: the Fighters’ names', () => {
  it('names the Fighters of 201 slots from two pieces of Registration ids, page after page', async () => {
    const { service, supabase } = bracket();

    const slots = (await service.getTournamentBracket('tournament-1'))!.slots;

    expect(slots.map((slot) => slot.redFighterName)).toEqual(names.map((name) => `Ben ${name}`));
    const pieces = filtersFor(supabase.from, 'registrations', 'in').map(([column, piece]) => [
      column,
      (piece as []).length,
    ]);
    expect(pieces).toEqual([
      ['id', 200],
      ['id', 200],
      ['id', 1],
      ['id', 1],
    ]);
    expect(selectsFor(supabase.from, 'registrations')).toEqual(Array(4).fill(REGISTRATIONS));
    expect(filtersFor(supabase.from, 'registrations', 'order')).toEqual(Array(4).fill(['id']));
    expect(filtersFor(supabase.from, 'registrations', 'gt')).toEqual([
      ['id', 'r-200'],
      ['id', 'r-201'],
    ]);
    expect(filtersFor(supabase.from, 'registrations', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  it('a failed read of its Fighters is a fault, never a bracket of nameless Fighters', async () => {
    const { service, supabase } = bracket([slotOf('001', 0)], [fighterOf('001')]);
    const asked = failCall(supabase.from, {
      table: 'registrations',
      verb: 'select',
      columns: REGISTRATIONS,
    });

    await expect(service.getTournamentBracket('tournament-1')).rejects.toEqual(
      new OwnWordsError(lostOf('the read of registrations')),
    );
    expect(asked()).toBe(true);
  });
});
