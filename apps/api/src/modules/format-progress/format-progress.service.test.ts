import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FormatProgressService } from './format-progress.service';

/**
 * Ruling 78: one answer to "is the last part of the format over?". Every query is recorded (table,
 * select string, each filter with its arguments) and answered by the test: the Supabase double
 * ignores columns and filters, so the test asserts them itself.
 */

interface Query {
  table: string;
  select?: string;
  head?: boolean;
  filters: Array<[string, ...unknown[]]>;
}
type Answer = { data?: unknown; count?: number | null };

function harness(answer: (q: Query) => Answer) {
  const queries: Query[] = [];
  const from = vi.fn((table: string) => {
    const q: Query = { table, filters: [] };
    queries.push(q);
    const settle = () => ({ error: null, data: null, ...answer(q) });
    const filter =
      (name: string) =>
      (...args: unknown[]) => (q.filters.push([name, ...args]), chain);
    const chain: Record<string, unknown> = {
      select: vi.fn((columns: string, options?: { head?: boolean }) => {
        q.select = columns;
        q.head = options?.head;
        return chain;
      }),
      eq: filter('eq'),
      in: filter('in'),
      not: filter('not'),
      is: filter('is'),
      gt: filter('gt'),
      maybeSingle: vi.fn(async () => settle()),
      then: (resolve: (value: unknown) => unknown) => resolve(settle()),
    };
    return chain;
  });
  const service = new FormatProgressService({ service: { from } } as never);
  return { service, queries };
}

const has = (q: Query, ...filter: [string, ...unknown[]]) =>
  q.filters.some((f) => JSON.stringify(f) === JSON.stringify(filter));

const SWISS_CONFIG = {
  roundCount: 3,
  seedingStrategy: 'random',
  pairingMethod: 'fold',
  grouping: { kind: 'points' },
  rankBy: 'swissPts',
  points: { win: 3, draw: 1, loss: 0, bye: 3 },
  tiebreakChain: [],
};
const FINALISED = { ...SWISS_CONFIG, finalized: { atRound: 2, at: 'x', byUserId: null } };

const POOLS_ONLY = {
  start: 'pools',
  poolRounds: 1,
  cuts: [],
  ranking: 'last-round',
  ending: 'none',
};
const SWISS_ONLY = { ...POOLS_ONLY, start: 'swiss' };
const SWISS_BRACKET = { ...POOLS_ONLY, start: 'swiss', ending: 'single_elim' };

interface World {
  format?: unknown;
  phases?: Array<{ id: string; type: string; round?: number; config_json?: unknown }>;
  /** Bouts left when no set-aside filter is sent, and when it is. */
  left?: number;
  leftWithoutSetAside?: number;
  phaseBouts?: number;
  winnerless?: number;
  swissRounds?: string[];
  setAside?: string[];
  /** Bracket slots with a voided bout, and those of them with a live bout again. */
  voidedSlots?: string[];
  replayed?: string[];
}

const slotRows = (ids: string[] | undefined) => ({
  data: (ids ?? []).map((id) => ({ bracket_slot_id: id })),
});

function world(o: World) {
  return (q: Query): Answer => {
    if (q.table === 'tournaments') return { data: { id: 't-1', format_json: o.format ?? null } };
    if (q.table === 'phases') return { data: o.phases ?? [] };
    if (q.table === 'swiss_rounds') {
      return { data: (o.swissRounds ?? []).map((status, i) => ({ id: `r${i}`, status })) };
    }
    if (q.select === 'bracket_slot_id, phases!inner(tournament_id, type)') {
      return slotRows(o.voidedSlots);
    }
    if (q.select === 'bracket_slot_id') return slotRows(o.replayed);
    if (q.table === 'matches' && !q.head) {
      return { data: (o.setAside ?? []).map((id) => ({ id })) };
    }
    if (has(q, 'is', 'winner_registration_id', null)) return { count: o.winnerless ?? 0 };
    if (q.select === 'id') return { count: o.phaseBouts ?? 6 };
    const setAsideSent = q.filters.some((f) => f[0] === 'not' && f[1] === 'id');
    return { count: setAsideSent ? (o.leftWithoutSetAside ?? 0) : (o.left ?? 0) };
  };
}

const POOL_PHASE = { id: 'p1', type: 'pool', round: 1 };
const BRACKET_PHASE = { id: 'b1', type: 'single_elim' };

afterEach(() => vi.restoreAllMocks());

describe('lastPartOver: the bracket is the last part', () => {
  it('over once the bracket has a champion; its phase is the one to follow', async () => {
    const { service } = harness(world({ phases: [POOL_PHASE, BRACKET_PHASE] }));
    expect(await service.lastPartOver('t-1')).toEqual({
      over: true,
      lastPart: { kind: 'bracket' },
      livePhaseId: 'b1',
    });
  });

  it('not over while a bout is left, a bracket bout has no winner, or no bracket exists', async () => {
    const phases = [POOL_PHASE, BRACKET_PHASE];
    expect((await harness(world({ phases, left: 1 })).service.lastPartOver('t-1')).over).toBe(
      false,
    );
    expect((await harness(world({ phases, winnerless: 1 })).service.lastPartOver('t-1')).over).toBe(
      false,
    );
  });

  it('asks the right questions: bouts left, then winnerless bracket bouts of this Tournament', async () => {
    const { service, queries } = harness(world({ phases: [POOL_PHASE, BRACKET_PHASE] }));
    await service.lastPartOver('t-1');
    const [left, winnerless] = queries.filter((q) => q.table === 'matches' && q.head);
    // Scoped to THIS Tournament through the phase, and neither completed nor voided.
    expect(left!.select).toBe('id, phases!inner(tournament_id)');
    expect(left!.filters).toEqual([
      ['eq', 'phases.tournament_id', 't-1'],
      ['not', 'status', 'in', '("completed","voided")'],
    ]);
    expect(winnerless!.select).toBe('id, phases!inner(tournament_id, type)');
    expect(winnerless!.filters).toEqual([
      ['eq', 'phases.tournament_id', 't-1'],
      ['in', 'phases.type', ['single_elim', 'double_elim']],
      ['eq', 'status', 'completed'],
      // A team bracket's winner is in `winner_team_id` (0282): a bout with either is decided.
      ['is', 'winner_registration_id', null],
      ['is', 'winner_team_id', null],
    ]);
  });

  it('waits on a bracket bout voided for a replay until its slot has a live bout again', async () => {
    const phases = [POOL_PHASE, BRACKET_PHASE];
    // The final voided to fight it again (0094 keeps the voided row beside the fresh one).
    const waiting = harness(
      world({ phases, voidedSlots: ['final', 'final', 'semi'], replayed: ['semi'] }),
    );
    expect((await waiting.service.lastPartOver('t-1')).over).toBe(false);
    const [voided, live] = waiting.queries.filter((q) => q.select?.startsWith('bracket_slot_id'));
    expect(voided!.filters).toEqual([
      ['eq', 'phases.tournament_id', 't-1'],
      ['in', 'phases.type', ['single_elim', 'double_elim']],
      ['eq', 'status', 'voided'],
    ]);
    expect(live!.table).toBe('matches');
    expect(live!.filters).toEqual([
      ['in', 'bracket_slot_id', ['final', 'semi']],
      ['not', 'status', 'eq', 'voided'],
    ]);
    const replayed = world({ phases, voidedSlots: ['final'], replayed: ['final'] });
    expect((await harness(replayed).service.lastPartOver('t-1')).over).toBe(true);
  });

  it('the default format with its Pools over and no bracket yet: not over, the Pools followed', async () => {
    const { service } = harness(world({ format: null, phases: [POOL_PHASE] }));
    expect(await service.lastPartOver('t-1')).toEqual({
      over: false,
      lastPart: { kind: 'bracket' },
      livePhaseId: 'p1',
    });
  });

  it('waits on a grand final the losers’ side won while its reset is not made yet', async () => {
    const config = { grandFinalReset: true, wbRounds: 2, lbRounds: 2 };
    const phases = [{ id: 'de', type: 'double_elim', config_json: config }];
    const slots = [
      { id: 'gf', round: 5, registration_a_id: 'wb-champ' },
      { id: 'reset', round: 6, registration_a_id: null },
    ];
    const answer = (winner: string) => (q: Query) =>
      q.table === 'bracket_slots'
        ? { data: slots }
        : q.table === 'matches' && q.select === 'bracket_slot_id, winner_registration_id'
          ? { data: [{ bracket_slot_id: 'gf', winner_registration_id: winner }] }
          : world({ phases })(q);
    expect((await harness(answer('lb-champ')).service.lastPartOver('t-1')).over).toBe(false);
    expect((await harness(answer('wb-champ')).service.lastPartOver('t-1')).over).toBe(true);
  });

  it('a Swiss phase finished early with a round unfought, then a bracket with a champion: over', async () => {
    // The unfought round's bouts are set aside (ruling 80): they are no bout left.
    const phases = [{ id: 's1', type: 'swiss', config_json: FINALISED }, BRACKET_PHASE];
    const { service, queries } = harness(
      world({
        format: SWISS_BRACKET,
        phases,
        left: 2,
        leftWithoutSetAside: 0,
        setAside: ['m-8', 'm-9'],
      }),
    );
    expect((await service.lastPartOver('t-1')).over).toBe(true);

    const setAside = queries.find((q) => q.table === 'matches' && !q.head)!;
    expect(setAside.select).toBe('id, swiss_rounds!inner(phase_id, round_number)');
    expect(setAside.filters).toEqual([
      ['eq', 'swiss_rounds.phase_id', 's1'],
      ['gt', 'swiss_rounds.round_number', 2],
    ]);
    const left = queries.find(
      (q) => q.table === 'matches' && q.select === 'id, phases!inner(tournament_id)',
    )!;
    expect(left.filters).toEqual([
      ['eq', 'phases.tournament_id', 't-1'],
      ['not', 'status', 'in', '("completed","voided")'],
      ['not', 'id', 'in', '(m-8,m-9)'],
    ]);
  });
});

describe('lastPartOver: the Swiss phase is the last part', () => {
  const swiss = (config: unknown) => [POOL_PHASE, { id: 's1', type: 'swiss', config_json: config }];

  it('over when finalised, even with a paired round unfought', async () => {
    const { service } = harness(world({ format: SWISS_ONLY, phases: swiss(FINALISED), left: 4 }));
    expect(await service.lastPartOver('t-1')).toEqual({
      over: true,
      lastPart: { kind: 'swiss' },
      livePhaseId: 's1',
    });
  });

  it('over when every configured round is complete, not before', async () => {
    const done = ['completed', 'completed', 'completed'];
    const { service, queries } = harness(
      world({ format: SWISS_ONLY, phases: swiss(SWISS_CONFIG), swissRounds: done }),
    );
    expect((await service.lastPartOver('t-1')).over).toBe(true);
    const rounds = queries.find((q) => q.table === 'swiss_rounds')!;
    expect(rounds.select).toBe('id, status');
    expect(rounds.filters).toEqual([['eq', 'phase_id', 's1']]);

    const twoOfThree = ['completed', 'completed', 'running'];
    const early = harness(
      world({ format: SWISS_ONLY, phases: swiss(SWISS_CONFIG), swissRounds: twoOfThree }),
    );
    expect((await early.service.lastPartOver('t-1')).over).toBe(false);
  });

  it('not over before the Swiss phase is made', async () => {
    const { service } = harness(world({ format: SWISS_ONLY, phases: [POOL_PHASE] }));
    expect(await service.lastPartOver('t-1')).toEqual({
      over: false,
      lastPart: { kind: 'swiss' },
      livePhaseId: 'p1',
    });
  });
});

describe('lastPartOver: the last pool round is the last part', () => {
  const twoRounds = {
    ...POOLS_ONLY,
    poolRounds: 2,
    cuts: [{ goOn: 8, by: 'overall', tiers: null }],
  };

  it('over when its phase has bouts and none is left', async () => {
    const { service, queries } = harness(world({ format: POOLS_ONLY, phases: [POOL_PHASE] }));
    expect(await service.lastPartOver('t-1')).toEqual({
      over: true,
      lastPart: { kind: 'pools', round: 1 },
      livePhaseId: 'p1',
    });
    const phases = queries.find((q) => q.table === 'phases')!;
    expect(phases.select).toBe('id, type, round, config_json');
    expect(phases.filters).toEqual([['eq', 'tournament_id', 't-1']]);
    const bouts = queries.find((q) => q.select === 'id')!;
    expect(bouts.filters).toEqual([['eq', 'phase_id', 'p1']]);
    const format = queries.find((q) => q.table === 'tournaments')!;
    expect(format.select).toBe('id, format_json');
  });

  it('not over with a bout left, with no bout in the phase, or before the round exists', async () => {
    const one = [POOL_PHASE];
    const left = harness(world({ format: POOLS_ONLY, phases: one, left: 1 }));
    expect((await left.service.lastPartOver('t-1')).over).toBe(false);
    const empty = harness(world({ format: POOLS_ONLY, phases: one, phaseBouts: 0 }));
    expect((await empty.service.lastPartOver('t-1')).over).toBe(false);
    // Two rounds, round 1 over: round 2 is the last part and does not exist yet.
    const early = harness(world({ format: twoRounds, phases: one }));
    expect(await early.service.lastPartOver('t-1')).toEqual({
      over: false,
      lastPart: { kind: 'pools', round: 2 },
      livePhaseId: 'p1',
    });
  });

  it('round 2 over: over, round 2 followed', async () => {
    const phases = [POOL_PHASE, { id: 'p2', type: 'pool', round: 2 }];
    const { service } = harness(world({ format: twoRounds, phases }));
    expect(await service.lastPartOver('t-1')).toEqual({
      over: true,
      lastPart: { kind: 'pools', round: 2 },
      livePhaseId: 'p2',
    });
  });
});

describe('lastPartOver, asked as if a press was made', () => {
  const none = new Set<string>();

  it('leaves out the bouts it ends, beside the set-aside ones, and asks the rest as always', async () => {
    const phases = [POOL_PHASE, { id: 's1', type: 'swiss', config_json: FINALISED }];
    const answer = world({ format: POOLS_ONLY, phases, left: 1, setAside: ['m-9'] });
    const { service, queries } = harness(answer);
    const press = { over: new Set(['m-1', 'm-2']), toFight: none };
    expect((await service.lastPartOver('t-1', press)).over).toBe(true);
    const left = queries.find((q) => q.select === 'id, phases!inner(tournament_id)')!;
    expect(left.filters).toEqual([
      ['eq', 'phases.tournament_id', 't-1'],
      ['not', 'status', 'in', '("completed","voided")'],
      ['not', 'id', 'in', '(m-9,m-1,m-2)'],
    ]);
  });

  it('counts the bouts it puts back: they are to fight again', async () => {
    const { service } = harness(world({ format: POOLS_ONLY, phases: [POOL_PHASE] }));
    const press = { over: none, toFight: new Set(['m-3']) };
    expect((await service.lastPartOver('t-1', press)).over).toBe(false);
  });
});

describe('lastPartOver: a damaged format', () => {
  it('is not over, names the Tournament in a warning, and reads nothing else', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const { service, queries } = harness(world({ format: { poolRounds: 7 } }));

    expect(await service.lastPartOver('t-1')).toEqual({
      over: false,
      lastPart: null,
      livePhaseId: null,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Tournament t-1'));
    expect(queries.map((q) => q.table)).toEqual(['tournaments']);
  });
});

describe('boutsLeft', () => {
  it('leaves out the set-aside bouts of a Swiss phase finalised early', async () => {
    const phases = [{ id: 's1', type: 'swiss', config_json: FINALISED }];
    const { service } = harness(
      world({ phases, left: 3, leftWithoutSetAside: 0, setAside: ['m-9'] }),
    );
    expect(await service.boutsLeft('t-1')).toBe(0);
  });

  it('counts every bout left when no Swiss phase was finalised', async () => {
    const { service, queries } = harness(world({ phases: [POOL_PHASE], left: 3 }));
    expect(await service.boutsLeft('t-1')).toBe(3);
    expect(queries.some((q) => q.table === 'matches' && !q.head)).toBe(false);
  });
});
