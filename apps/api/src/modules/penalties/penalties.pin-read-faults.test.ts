import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase, selectsFor, supabaseChain } from '../../common/testing/supabase-chain';
import { fighterStatusDouble } from '../matches/fighter-status.fixtures';
import { PenaltiesService } from './penalties.service';

/**
 * Ruling 1162. A ruleset pin is locked once a bout it rules has started. An organiser clears the
 * pin of a Tournament under way: a blip on the read of the pin of now read as "no pin", so "no
 * change", and the lock was never asked: the pin was cleared under bouts already fought. A blip is
 * now a fault, and nothing is written.
 */

const ADMIN = 'a0000000-0000-4000-8000-000000000001';
const FETCH_FAILED = { code: '', message: 'TypeError: fetch failed' };

/** A Tournament under way that pins `cards`, its Event too; the pin's read meets a blip. */
function doorWithBlipOn(table: string) {
  quietFailedCalls();
  const db = mockSupabase({
    tournaments: { rows: [{ id: 't-1', event_id: 'e-1', penalty_ruleset_id: 'cards' }] },
    events: { rows: [{ id: 'e-1', organization_id: 'org-1', penalty_ruleset_id: 'cards' }] },
    platform_roles: { rows: [{ user_id: ADMIN, role: 'super_admin' }] },
  });
  const seeded = db.from.getMockImplementation()!;
  db.from.mockImplementation((name: string) => {
    const chain = seeded(name);
    if (name !== table) return chain;
    const read = chain.select;
    chain.select = vi.fn((columns?: string, ...rest: unknown[]) =>
      columns === 'penalty_ruleset_id'
        ? supabaseChain({ data: null, error: FETCH_FAILED })
        : (read as (...a: unknown[]) => unknown)(columns, ...rest),
    ) as never;
    return chain;
  });
  const none = undefined;
  const service = new PenaltiesService(
    db as never,
    none,
    none,
    none,
    none,
    none,
    fighterStatusDouble(),
  );
  return { db, service };
}

const CLEAR = { penaltyRulesetId: null } as never;

describe('a blip on the pin of now is a fault, never "no pin"', () => {
  it('the Tournament’s pin: nothing is cleared', async () => {
    const { db, service } = doorWithBlipOn('tournaments');

    await expect(service.assignTournamentRuleset('t-1', CLEAR, ADMIN)).rejects.toEqual(
      new OwnWordsError('the read of tournaments: no code'),
    );
    expect(selectsFor(db.from, 'tournaments')).toEqual(['event_id', 'penalty_ruleset_id']);
    expect(db.writes).toEqual([]);
  });

  it('the Event’s default: nothing is cleared', async () => {
    const { db, service } = doorWithBlipOn('events');

    await expect(service.assignEventRuleset('e-1', CLEAR, ADMIN)).rejects.toEqual(
      new OwnWordsError('the read of events: no code'),
    );
    expect(db.writes).toEqual([]);
  });
});
