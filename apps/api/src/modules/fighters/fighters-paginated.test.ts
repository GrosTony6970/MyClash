import { describe, it, expect } from 'vitest';
import { FightersService } from './fighters.service';

/**
 * Unit tests for listMatchesPaginated.
 * We test the pure data-shaping logic by stubbing the Supabase service
 * with canned responses, without hitting a real database.
 */

type Row = Record<string, unknown>;

/**
 * A stub's tables, plus the public-profile check (rulings 174, 176, 177): the profile stands not on
 * its own (`.in().or()` on `global_persons` finds none), holds no staff role and has no roster row.
 */
const NO_ROWS = new Set(['persons', 'event_referees', 'event_instructors']);
const withNoRoster =
  (from: (table: string) => unknown) =>
  (table: string): unknown => {
    const none = async () => ({ data: [], error: null });
    if (NO_ROWS.has(table)) return { select: () => ({ in: none }) };
    const stub = from(table) as { select: (columns: string) => object };
    if (table !== 'global_persons') return stub;
    return { select: (columns: string) => ({ ...stub.select(columns), in: () => ({ or: none }) }) };
  };

// A simpler stub that works for the actual method's call chain
function buildService(supabase: object): FightersService {
  return new FightersService(supabase as never, {} as never, {} as never);
}

/**
 * A fighter (red, `reg-002`) with ONE bout against `opp-reg-002`, whose result columns the test
 * sets. `projection()` is what the history asked of `matches`.
 */
const HISTORY_REG: Row = {
  id: 'reg-002',
  tournament_id: 't-002',
  tournaments: {
    id: 't-002',
    name: 'Longsword Open',
    weapon: 'Longsword',
    status: 'completed',
    events: {
      id: 'evt-002',
      status: 'completed',
      name: 'HEMA Fest 2026',
      start_date: '2026-06-01',
      end_date: null,
    },
  },
};

/** The `matches` read chain of the history, answering with one bout of `reg-002`. */
function historyMatches(result: Row): object {
  const bout: Row = {
    id: 'm-002',
    scheduled_at: '2026-06-01T10:00:00Z',
    created_at: '2026-06-01T09:00:00Z',
    red_registration_id: 'reg-002',
    blue_registration_id: 'opp-reg-002',
    phases: { tournament_id: 't-002' },
    ...result,
  };
  const range = () => Promise.resolve({ data: [bout], error: null, count: 1 });
  return { or: () => ({ neq: () => ({ order: () => ({ order: () => ({ range }) }) }) }) };
}

function oneBoutHistory(result: Row): { stub: object; projection: () => string } {
  const oppRegId = 'opp-reg-002';
  const registration = HISTORY_REG;
  const matches = historyMatches(result);
  let matchesProjection = '';
  const stub = {
    service: {
      from: withNoRoster((table: string) => {
        if (table === 'global_persons') {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: { id: 'fighter-uuid-002' }, error: null }),
              }),
            }),
          };
        }
        if (table === 'registrations') {
          return {
            select: () => ({
              eq: () => ({ data: [registration], error: null, then: undefined }),
              in: () => ({
                data: [{ id: oppRegId, persons: { global_persons: { display_name: 'Opp' } } }],
                error: null,
              }),
            }),
          };
        }
        if (table === 'matches') {
          return {
            select: (cols: string) => {
              matchesProjection = cols;
              return matches;
            },
          };
        }
        return { select: () => ({}) };
      }),
    },
  };
  return { stub, projection: () => matchesProjection };
}

describe('FightersService.listMatchesPaginated', () => {
  it('returns matches in reverse chronological order with correct shape', async () => {
    const fighterId = 'fighter-uuid-001';
    const regId = 'reg-001';
    const oppRegId = 'opp-reg-001';

    const registration: Row = {
      id: regId,
      tournament_id: 't-001',
      tournaments: {
        id: 't-001',
        name: 'Longsword Open',
        weapon: 'Longsword',
        // A public Tournament of a public Event: the only kind a fighter's page shows (163).
        status: 'completed',
        events: {
          id: 'evt-001',
          status: 'completed',
          name: 'HEMA Fest 2025',
          slug: 'hema-fest-2025',
          start_date: '2025-06-01',
          end_date: null,
        },
      },
    };

    const match1: Row = {
      id: 'm-001',
      status: 'completed',
      scheduled_at: '2025-06-01T10:00:00Z',
      created_at: '2025-06-01T09:00:00Z',
      red_registration_id: regId,
      blue_registration_id: oppRegId,
      winner_registration_id: regId,
      red_score: 5,
      blue_score: 3,
      phases: { tournament_id: 't-001' },
    };

    // Post-0083: opponent name nests through persons.global_persons —
    // matches the rewritten getOpponentSummary embed.
    const oppReg: Row = {
      id: oppRegId,
      persons: { global_person_id: 'gp-opp', global_persons: { display_name: 'Jean Dupont' } },
    };

    // Build a service with a hand-rolled stub
    const supabaseStub = {
      service: {
        from: withNoRoster((table: string) => {
          if (table === 'global_persons') {
            return {
              select: () => ({
                eq: (_col: string, _val: string) => ({
                  maybeSingle: async () => ({
                    data: { id: fighterId },
                    error: null,
                  }),
                }),
              }),
            };
          }
          if (table === 'registrations') {
            return {
              select: (_cols: string) => {
                // distinguish fighter regs from opponent lookup by a closure trick
                const obj = {
                  eq: (_col: string, _val: string) => ({
                    // Return the fighter's registrations
                    data: [registration],
                    error: null,
                    // Supabase resolves via then
                    then: undefined,
                  }),
                  in: (_col: string, _ids: string[]) => ({
                    data: [oppReg],
                    error: null,
                  }),
                };
                return obj;
              },
            };
          }
          if (table === 'matches') {
            return {
              select: () => ({
                or: () => ({
                  neq: () => ({
                    order: () => ({
                      order: () => ({
                        range: () => Promise.resolve({ data: [match1], error: null, count: 1 }),
                      }),
                    }),
                  }),
                }),
              }),
            };
          }
          return { select: () => ({}) };
        }),
      },
    };

    const service = buildService(supabaseStub);
    const result = await service.listMatchesPaginated('some-slug', { limit: 20, offset: 0 });

    expect(result.total).toBe(1);
    expect(result.items).toHaveLength(1);

    const item = result.items[0];
    expect(item).toBeDefined();
    if (!item) throw new Error('item undefined');
    expect(item.id).toBe('m-001');
    expect(item.outcome).toBe('win');
    expect(item.ourScore).toBe(5);
    expect(item.opponentScore).toBe(3);
    expect(item.opponentName).toBe('Jean Dupont');
    expect(item.eventName).toBe('HEMA Fest 2025');
    // Where the bout's page is, and the day the line shows (quick win F21).
    expect(item.eventSlug).toBe('hema-fest-2025');
    expect(item.eventDate).toBe('2025-06-01');
    expect(item.weapon).toBe('Longsword');
    expect(item.tournamentName).toBe('Longsword Open');
    expect(item.status).toBe('completed');
  });

  /**
   * A bout stopped by the doubles ceiling is a LOSS FOR BOTH. It is 0-0 with no
   * winner, so neither the winner test nor the score test can see it — the
   * history showed the fighter a DRAW.
   *
   * This is the only test that covers the WIRING rather than the rule:
   * `deriveMatchOutcome` is unit-tested next door, but stripping `end_reason`
   * from the select and from the row mapping left all 140 tests in this module
   * green while PostgREST would simply stop returning the column.
   */
  it('reads a doubles-ceiling bout as a loss, and asks for the column that says so', async () => {
    const history = oneBoutHistory({
      status: 'completed',
      winner_registration_id: null,
      end_reason: 'max_doubles',
      red_score: 0,
      blue_score: 0,
    });

    const result = await buildService(history.stub).listMatchesPaginated('some-slug', {
      limit: 20,
      offset: 0,
    });

    expect(result.items[0]?.outcome).toBe('loss');
    // The canned stub answers with `end_reason` whether or not the query asked
    // for it, so the projection has to be asserted directly.
    expect(history.projection()).toContain('end_reason');
  });

  it('gives a bout still in play no result, whoever leads', async () => {
    // The history lists every bout that started. A running 3-1 bout used to read W for the
    // fighter ahead; it has a score, not a result.
    const history = oneBoutHistory({
      status: 'running',
      winner_registration_id: null,
      end_reason: null,
      red_score: 3,
      blue_score: 1,
    });

    const result = await buildService(history.stub).listMatchesPaginated('some-slug', {
      limit: 20,
      offset: 0,
    });

    expect(result.items[0]?.outcome).toBeNull();
    expect(result.items[0]?.ourScore).toBe(3);
  });

  it('listMatchesPaginated respects limit + offset', async () => {
    const fighterId = 'fighter-uuid-002';
    const regId = 'reg-002';

    const registration: Row = {
      id: regId,
      tournament_id: 't-002',
      tournaments: {
        id: 't-002',
        name: 'Sabre Cup',
        weapon: 'Sabre',
        status: 'completed',
        events: {
          id: 'evt-002',
          status: 'completed',
          name: 'City Cup 2025',
          start_date: '2025-09-01',
          end_date: null,
        },
      },
    };

    // Second page: offset=1, limit=1 → only 1 item from a total of 3
    let capturedOffset: number | null = null;

    const supabaseStub = {
      service: {
        from: withNoRoster((table: string) => {
          if (table === 'global_persons') {
            return {
              select: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { id: fighterId }, error: null }),
                }),
              }),
            };
          }
          if (table === 'registrations') {
            return {
              select: () => ({
                eq: () => ({ data: [registration], error: null }),
                in: () => ({ data: [], error: null }),
              }),
            };
          }
          if (table === 'matches') {
            return {
              select: () => ({
                or: () => ({
                  neq: () => ({
                    order: () => ({
                      order: () => ({
                        range: (from: number) => {
                          capturedOffset = from;
                          const allMatches: Row[] = [
                            {
                              id: 'm-a',
                              status: 'completed',
                              scheduled_at: '2025-09-03T10:00:00Z',
                              created_at: '2025-09-01T09:00:00Z',
                              red_registration_id: regId,
                              blue_registration_id: null,
                              winner_registration_id: regId,
                              red_score: 5,
                              blue_score: 2,
                              phases: { tournament_id: 't-002' },
                            },
                          ];
                          return Promise.resolve({ data: allMatches, error: null, count: 3 });
                        },
                      }),
                    }),
                  }),
                }),
              }),
            };
          }
          return { select: () => ({}) };
        }),
      },
    };

    const service = buildService(supabaseStub);

    // First page
    const page1 = await service.listMatchesPaginated('some-slug', { limit: 1, offset: 0 });
    expect(page1.total).toBe(3);
    expect(capturedOffset).toBe(0);

    // Second page
    const page2 = await service.listMatchesPaginated('some-slug', { limit: 1, offset: 1 });
    expect(page2.total).toBe(3);
    expect(capturedOffset).toBe(1);
  });
});
