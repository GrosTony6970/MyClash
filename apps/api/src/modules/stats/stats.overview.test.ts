import { beforeEach, describe, expect, it, vi } from 'vitest';
import { StatsService } from './stats.service';

/** The overview of a Tournament: its figures are counted on it, its top five come from its Fighters. */
const rpcMock = vi.fn();
const fromMock = vi.fn();

const makeService = () =>
  new StatsService({ service: { rpc: rpcMock, from: fromMock } } as never, {} as never);

// from('matches'|'exchanges').select(id,{count,head}).eq().eq()/.neq() → { count }
function makeCountChain(count: number | null, error: { message: string } | null = null) {
  const chain = Object.assign(Promise.resolve({ count, data: null, error })) as Promise<{
    count: number | null;
  }> &
    Record<string, unknown>;
  for (const k of ['select', 'eq', 'neq', 'in']) chain[k] = vi.fn().mockReturnValue(chain);
  return chain;
}

/** The exchanges of a Tournament by type, and its entries by club: what the overview counts. */
function wireOverview(byType: Record<string, number>, clubIds: Array<string | null>) {
  type Chain = Record<'select' | 'eq' | 'neq' | 'in', ReturnType<typeof vi.fn>>;
  const chains: Record<string, Chain[]> = {};
  fromMock.mockImplementation((table: string) => {
    let type: string | null = null;
    const answer = () => {
      if (table === 'registrations')
        return { data: clubIds.map((club_id) => ({ persons: { club_id } })), error: null };
      if (table === 'matches') return { count: 5, error: null };
      // The count of the type it was asked for, or of all.
      const all = Object.values(byType).reduce((sum, n) => sum + n, 0);
      return { count: type === null ? all : (byType[type] ?? 0), error: null };
    };
    const chain = {
      select: vi.fn(() => chain),
      neq: vi.fn(() => chain),
      in: vi.fn(() => chain),
      eq: vi.fn((column: string, value: string) => {
        if (column === 'type') type = value;
        return chain;
      }),
      then: (ok: (value: unknown) => unknown) => Promise.resolve(answer()).then(ok),
    };
    (chains[table] ??= []).push(chain);
    return chain;
  });
  return chains;
}

// A raw MV/function row (snake_case, as PostgREST returns it).
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    registration_id: 'r1',
    person_id: 'p1',
    given_name: 'Ann',
    family_name: 'Red',
    club_name: 'Lyon',
    doubles: 2,
    blows_given: 3,
    blows_received: 2,
    afterblows_received_total: 0,
    points_given: 3,
    points_received: 1,
    total_exchanges: 5,
    hit_ratio: 1.5,
    point_ratio: 3,
    ...overrides,
  };
}

beforeEach(() => {
  rpcMock.mockReset();
  fromMock.mockReset();
});

describe('getTournamentOverview', () => {
  it('counts the figures on the Tournament and takes the top five from the Fighters', async () => {
    // Two fighters: A (ratio 1.5, club Lyon), B (ratio null, club Paris).
    rpcMock.mockResolvedValue({
      data: [
        row({
          registration_id: 'r1',
          given_name: 'Ann',
          club_name: 'Lyon',
          doubles: 2,
          hit_ratio: 1.5,
        }),
        row({
          registration_id: 'r2',
          given_name: 'Bob',
          club_name: 'Paris',
          doubles: 2,
          hit_ratio: null,
        }),
      ],
      error: null,
    });
    const chains = wireOverview({ clean: 6, afterblow: 1, double: 2, no_exchange: 1 }, [
      'lyon',
      'paris',
      'lyon',
      null,
    ]);

    const o = await makeService().getTournamentOverview('tour-1');

    // Four entries; one of them has not fought yet, and one has no club.
    expect(o.participantCount).toBe(4);
    expect(o.matchCount).toBe(5);
    expect(o.exchangeCount).toBe(10);
    expect(o.cleanCount).toBe(6);
    expect(o.afterblowCount).toBe(1);
    expect(o.doublesCount).toBe(2);
    // round(2 / 10 * 100) = 20
    expect(o.doublesPercent).toBe(20);
    expect(o.clubCount).toBe(2);
    // only fighters with a non-null hitRatio appear in topFighters
    expect(o.topFighters).toHaveLength(1);
    expect(o.topFighters[0]).toMatchObject({ name: 'Ann Red', club: 'Lyon', hitRatio: 1.5 });

    // Regression guard: matches/exchanges have no tournament_id column — the
    // counts MUST reach the tournament through phases, never a direct
    // .eq('tournament_id', …) (which PostgREST-400s and silently returns 0).
    expect(chains['matches']?.[0]?.select).toHaveBeenCalledWith('id, phases!inner(tournament_id)', {
      count: 'exact',
      head: true,
    });
    expect(chains['matches']?.[0]?.eq).toHaveBeenCalledWith('phases.tournament_id', 'tour-1');
    expect(chains['exchanges']).toHaveLength(4);
    for (const chain of chains['exchanges']!) {
      expect(chain.select).toHaveBeenCalledWith('id, matches!inner(phases!inner(tournament_id))', {
        count: 'exact',
        head: true,
      });
      expect(chain.eq).toHaveBeenCalledWith('matches.phases.tournament_id', 'tour-1');
      // A voided bout took no place, and a voided exchange neither.
      expect(chain.neq).toHaveBeenCalledWith('matches.status', 'voided');
      expect(chain.eq).toHaveBeenCalledWith('voided', false);
    }
    const [entries] = chains['registrations']!;
    expect(entries!.select).toHaveBeenCalledWith('id, persons(club_id)');
    expect(entries!.eq).toHaveBeenCalledWith('tournament_id', 'tour-1');
    expect(entries!.in).toHaveBeenCalledWith('status', ['registered', 'checked_in']);
  });

  // A team's bout names no Fighter, so the per-Fighter functions answer nothing at all.
  it('gives a team Tournament its participants, clubs and doubles', async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });
    wireOverview({ clean: 150, afterblow: 30, double: 20 }, ['lyon', 'lyon', 'paris', 'paris']);

    const o = await makeService().getTournamentOverview('tour-1');

    expect(o).toMatchObject({
      participantCount: 4,
      clubCount: 2,
      exchangeCount: 200,
      doublesCount: 20,
      doublesPercent: 10,
      topFighters: [],
    });
  });

  it('surfaces (does not swallow) a count-query error', async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });
    // A broken count query (e.g. an unknown column) must throw, not become 0.
    fromMock.mockImplementation(() =>
      makeCountChain(null, { message: 'column "tournament_id" does not exist' }),
    );

    await expect(makeService().getTournamentOverview('tour-1')).rejects.toThrow(
      /count(Matches|Exchanges) failed|the read of registrations/,
    );
  });

  it('counts the completed bouts alone, through the phases', async () => {
    const chains = wireOverview({}, []);
    expect(await makeService().countCompletedMatches('tour-1')).toBe(5);
    const [matches] = chains['matches']!;
    expect(matches!.eq).toHaveBeenCalledWith('phases.tournament_id', 'tour-1');
    expect(matches!.eq).toHaveBeenCalledWith('status', 'completed');
  });

  it('reports 0 doubles% when there are no exchanges', async () => {
    rpcMock.mockResolvedValue({ data: [], error: null });
    fromMock.mockImplementation(() => makeCountChain(0));

    const o = await makeService().getTournamentOverview('tour-1');
    expect(o.participantCount).toBe(0);
    expect(o.doublesPercent).toBe(0);
    expect(o.topFighters).toEqual([]);
  });
});
