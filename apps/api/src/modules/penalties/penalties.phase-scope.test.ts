import { describe, expect, it } from 'vitest';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { penaltiesOver } from '../matches/fighter-status.fixtures';

/**
 * Where a Fighter's earlier offences are counted. "Per phase" read the whole Tournament's, as "Per
 * tournament" does: a yellow of the Pools made the next one, in the bracket, a red (ruling 2045).
 */
async function scopeOf(accumulationScope: string) {
  const db = mockSupabase({
    matches: {
      rows: [
        {
          id: 'm1',
          status: 'running',
          red_registration_id: 'reg-red',
          blue_registration_id: null,
          phase_id: 'phase-bracket',
          match_rules: { penalty_ruleset_id: 'cards' },
        },
      ],
    },
    phases: { rows: [{ id: 'phase-bracket', tournament_id: 't1' }] },
    tournaments: { rows: [{ id: 't1', event_id: 'e1' }] },
    events: { rows: [{ id: 'e1', organization_id: 'org-1' }] },
    penalty_rulesets: { rows: [{ id: 'cards', accumulation_scope: accumulationScope }] },
    match_penalties: { rows: [] },
  });
  await penaltiesOver(db, {} as never).getPenaltyScopeForMatch('m1');
  const [, , , scope] = filtersFor(db.from, 'match_penalties', 'eq');
  return { select: selectsFor(db.from, 'match_penalties')[0], scope };
}

describe('the cards that count before a new one', () => {
  it.each([
    ['match', '*', ['match_id', 'm1']],
    ['phase', '*, matches!inner(phase_id)', ['matches.phase_id', 'phase-bracket']],
    ['tournament', '*', ['tournament_id', 't1']],
  ])('"%s"', async (accumulationScope, select, scope) => {
    expect(await scopeOf(accumulationScope)).toEqual({ select, scope });
  });
});
