import { describe, expect, it, vi } from 'vitest';
import { TournamentCompletionService } from './tournament-completion.service';

/**
 * Ruling 892, as S4 left it: a Tournament completes by itself — (1) once the last part of its
 * format is over, (2) when its Event completes — and runs again when a bout of it reopens while
 * its Event is live. "Over" and "bouts left" are `FormatProgressService`'s answers (ruling 78),
 * doubled here; its own tests hold the bracket, Swiss and Pool rules.
 *
 * Every query is recorded (table, select string, each filter with its arguments) and answered by
 * the test, because a double that answers whatever was asked lets a dropped filter pass.
 */

interface Query {
  table: string;
  select?: string;
  update?: Record<string, unknown>;
  filters: Array<[string, ...unknown[]]>;
}
type Answer = { data?: unknown; error?: null };

interface Progress {
  /** The last part is over. */
  over?: boolean;
  /** Bouts left to fight, set-aside bouts left out. */
  left?: number;
}

function harness(
  answer: (q: Query) => Answer,
  progressOf: Progress | ((id: string) => Progress) = {},
) {
  const queries: Query[] = [];
  const from = vi.fn((table: string) => {
    const q: Query = { table, filters: [] };
    queries.push(q);
    const settle = () => ({ error: null, data: null, ...answer(q) });
    const filter =
      (name: string) =>
      (...args: unknown[]) => (q.filters.push([name, ...args]), chain);
    const chain: Record<string, unknown> = {
      select: vi.fn((columns: string) => ((q.select = columns), chain)),
      update: vi.fn((row: Record<string, unknown>) => ((q.update = row), chain)),
      eq: filter('eq'),
      in: filter('in'),
      maybeSingle: vi.fn(async () => settle()),
      then: (resolve: (value: unknown) => unknown) => resolve(settle()),
    };
    return chain;
  });
  const of = (id: string) => (typeof progressOf === 'function' ? progressOf(id) : progressOf);
  const progress = {
    lastPartOver: vi.fn(async (id: string) => ({
      over: of(id).over ?? false,
      lastPart: { kind: 'pools', round: 1 },
      livePhaseId: null,
    })),
    boutsLeft: vi.fn(async (id: string) => of(id).left ?? 0),
  };
  const resultsPublished = vi.fn().mockResolvedValue(undefined);
  const service = new TournamentCompletionService(
    { service: { from } } as never,
    { resultsPublished } as never,
    progress as never,
  );
  const writes = () => queries.filter((q) => q.update);
  return { service, queries, writes, resultsPublished, progress };
}

/** The world of one Tournament: its status, its Event's status, whether a status write lands. */
function world(o: { status: string; eventStatus?: string; moved?: boolean }) {
  return (q: Query): Answer => {
    if (q.update) return { data: o.moved === false ? [] : [{ id: 't-1' }] };
    if (q.table === 'tournaments' && q.select?.includes('events!inner')) {
      return { data: { id: 't-1', events: { status: o.eventStatus ?? 'running' } } };
    }
    if (q.table === 'tournaments') return { data: { id: 't-1', status: o.status } };
    throw new Error(`unexpected query on ${q.table}`);
  };
}

describe('settleAfterBout: rule 1, the last part of the format is over', () => {
  it('completes a running Tournament and publishes its results, from the status it read', async () => {
    const { service, writes, resultsPublished, progress } = harness(world({ status: 'running' }), {
      over: true,
    });

    await expect(service.settleAfterBout('t-1')).resolves.toBe(true);

    expect(progress.lastPartOver).toHaveBeenCalledWith('t-1');
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.update).toMatchObject({ status: 'completed' });
    expect(writes()[0]!.filters).toEqual([
      ['eq', 'id', 't-1'],
      ['eq', 'status', 'running'],
    ]);
    expect(resultsPublished).toHaveBeenCalledWith('t-1');
  });

  it('a Pools-only Tournament ends at its last Pool bout: completed, one results notice', async () => {
    // The shared check says the last pool round is over (format ending `none`).
    const { service, writes, resultsPublished } = harness(world({ status: 'running' }), {
      over: true,
    });
    await service.settleAfterBout('t-1');
    expect(writes().map((w) => w.update!['status'])).toEqual(['completed']);
    expect(resultsPublished).toHaveBeenCalledTimes(1);
  });

  it('a withdrawal that closes two Pools asks twice: the Tournament ends once, one notice', async () => {
    // `completeUnits` hands one bout per Pool on; each reaches settleAfterBout. The status is read
    // again on each ask, so the second finds it completed, with no bout left: it writes nothing.
    let status = 'running';
    const answer = (q: Query): Answer => {
      if (q.update) {
        const from = q.filters.find((f) => f[1] === 'status')?.[2];
        if (from !== status) return { data: [] };
        status = q.update['status'] as string;
        return { data: [{ id: 't-1' }] };
      }
      return { data: { id: 't-1', status } };
    };
    const { service, writes, resultsPublished } = harness(answer, { over: true, left: 0 });

    await service.settleAfterBout('t-1');
    await service.settleAfterBout('t-1');

    expect(writes().map((w) => w.update!['status'])).toEqual(['completed']);
    expect(resultsPublished).toHaveBeenCalledTimes(1);
  });

  it('waits while the last part is not over (a bracket follows the Pools, a bout is left)', async () => {
    const { service, writes } = harness(world({ status: 'running' }), { over: false });
    await service.settleAfterBout('t-1');
    expect(writes()).toHaveLength(0);
  });

  it('leaves a draft: completing it would show it', async () => {
    const { service, writes, progress } = harness(world({ status: 'draft' }), { over: true });
    await service.settleAfterBout('t-1');
    expect(writes()).toHaveLength(0);
    expect(progress.lastPartOver).not.toHaveBeenCalled();
  });

  it('says before a press whether it completes the Tournament: asks as if, writes nothing', async () => {
    const press = { over: new Set(['m-1']), toFight: new Set<string>() };
    const asked = async (status: string, over: boolean) => {
      const { service, writes, progress } = harness(world({ status }), { over });
      const answer = await service.completesOnce('t-1', press);
      expect(writes()).toEqual([]);
      return { answer, calls: progress.lastPartOver.mock.calls };
    };
    expect(await asked('running', true)).toEqual({ answer: true, calls: [['t-1', press]] });
    expect(await asked('published', false)).toMatchObject({ answer: false });
    expect(await asked('draft', true)).toEqual({ answer: false, calls: [] });
  });

  it('sends nothing when the status moved meanwhile (the other last bout, an organiser)', async () => {
    const { service, resultsPublished } = harness(world({ status: 'running', moved: false }), {
      over: true,
    });
    await expect(service.settleAfterBout('t-1')).resolves.toBe(false);
    expect(resultsPublished).not.toHaveBeenCalled();
  });

  it('puts the status back when the notice fails, so the next ask announces again', async () => {
    const { service, writes, resultsPublished } = harness(world({ status: 'running' }), {
      over: true,
    });
    resultsPublished.mockRejectedValueOnce(new Error('queue down'));

    await expect(service.settleAfterBout('t-1')).rejects.toThrow('queue down');

    expect(writes().map((w) => [w.update!['status'], w.filters[1]])).toEqual([
      ['completed', ['eq', 'status', 'running']],
      ['running', ['eq', 'status', 'completed']],
    ]);
  });

  it('runs a completed Tournament again when a correction gave it a bout to fight', async () => {
    const { service, writes } = harness(world({ status: 'completed' }), { left: 1 });
    await expect(service.settleAfterBout('t-1')).resolves.toBe(true);
    expect(writes().map((w) => w.update!['status'])).toEqual(['running']);
    expect(writes()[0]!.filters).toContainEqual(['eq', 'status', 'completed']);
  });

  it('leaves it completed when the only bouts left are set aside (ruling 80)', async () => {
    // `boutsLeft` leaves out a finalised Swiss phase's unfought round: a set-aside bout fought
    // after the finalise changes nothing and restarts nothing.
    const { service, writes, progress } = harness(world({ status: 'completed' }), { left: 0 });
    await expect(service.settleAfterBout('t-1')).resolves.toBe(false);
    expect(progress.boutsLeft).toHaveBeenCalledWith('t-1');
    expect(writes()).toHaveLength(0);
  });
});

describe('completeIfOver: bouts were deleted', () => {
  it('completes an open Tournament whose last part is over, with its results notice', async () => {
    const { service, writes, resultsPublished } = harness(world({ status: 'running' }), {
      over: true,
    });
    await expect(service.completeIfOver('t-1')).resolves.toBe(true);
    expect(writes().map((w) => w.update!['status'])).toEqual(['completed']);
    expect(resultsPublished).toHaveBeenCalledWith('t-1');
  });

  // The review of the Pool delete: Marie ended Longsword by hand, two Pools still unfought, then
  // deleted Pool 1. A delete makes no bout to fight: her Tournament stays ended.
  it('never reopens a completed Tournament, bouts left or not', async () => {
    const { service, writes, progress } = harness(world({ status: 'completed' }), { left: 3 });
    await expect(service.completeIfOver('t-1')).resolves.toBe(false);
    expect(writes()).toHaveLength(0);
    expect(progress.boutsLeft).not.toHaveBeenCalled();
  });

  it('waits while the last part is not over, and leaves a draft', async () => {
    const running = harness(world({ status: 'running' }), { over: false });
    await expect(running.service.completeIfOver('t-1')).resolves.toBe(false);
    const draft = harness(world({ status: 'draft' }), { over: true });
    await expect(draft.service.completeIfOver('t-1')).resolves.toBe(false);
    expect([...running.writes(), ...draft.writes()]).toEqual([]);
  });
});

describe('reopenUnlessOver: a Swiss phase resumed', () => {
  it('runs a completed Tournament again when its last part is no longer over', async () => {
    // Finalised at a round before the last, then resumed: not finished, though nothing is paired.
    const { service, writes } = harness(world({ status: 'completed' }), { over: false });
    await service.reopenUnlessOver('t-1');
    expect(writes().map((w) => w.update!['status'])).toEqual(['running']);
  });

  it('leaves it completed when its last part is still over (finalised after the last round)', async () => {
    const { service, writes } = harness(world({ status: 'completed' }), { over: true });
    await service.reopenUnlessOver('t-1');
    expect(writes()).toHaveLength(0);
  });

  it('touches nothing that is not completed', async () => {
    const { service, writes, progress } = harness(world({ status: 'running' }), { over: false });
    await service.reopenUnlessOver('t-1');
    expect(writes()).toHaveLength(0);
    expect(progress.lastPartOver).not.toHaveBeenCalled();
  });
});

describe('reopenForBoutUndone', () => {
  it('runs a completed Tournament again while its Event is live', async () => {
    const { service, queries, writes } = harness(world({ status: 'completed' }));
    await service.reopenForBoutUndone('t-1');
    expect(writes().map((w) => w.update!['status'])).toEqual(['running']);
    expect(queries.some((q) => q.select === 'id, events!inner(status)')).toBe(true);
  });

  it('leaves it completed once its Event is over', async () => {
    for (const eventStatus of ['completed', 'archived']) {
      const { service, writes } = harness(world({ status: 'completed', eventStatus }));
      await service.reopenForBoutUndone('t-1');
      expect(writes()).toHaveLength(0);
    }
  });
});

describe('completeOpenTournaments: rule 2, the Event completes', () => {
  const open = (q: Query): Answer => {
    if (q.update) return { data: [{ id: 'x' }] };
    return {
      data: [
        { id: 't-pools', status: 'running' },
        { id: 't-swiss', status: 'published' },
      ],
    };
  };

  it('completes every open Tournament of the Event and announces each', async () => {
    const { service, queries, writes, resultsPublished } = harness(open);

    expect(await service.completeOpenTournaments('ev-1')).toEqual(['t-pools', 't-swiss']);

    expect(queries[0]!.filters).toEqual([
      ['eq', 'event_id', 'ev-1'],
      ['in', 'status', ['published', 'running']],
    ]);
    expect(writes().map((w) => w.filters)).toEqual([
      [
        ['eq', 'id', 't-pools'],
        ['eq', 'status', 'running'],
      ],
      [
        ['eq', 'id', 't-swiss'],
        ['eq', 'status', 'published'],
      ],
    ]);
    expect(resultsPublished.mock.calls).toEqual([['t-pools'], ['t-swiss']]);
  });

  it('tells nobody when the Event went straight from draft: old news (ruling 190)', async () => {
    const { service, writes, resultsPublished } = harness(open);
    await service.completeOpenTournaments('ev-1', { announce: false });
    expect(writes()).toHaveLength(2);
    expect(resultsPublished).not.toHaveBeenCalled();
  });
});

describe('reopenUnfinishedOfEvent: an Event put back from completed', () => {
  it('runs again each completed Tournament with a bout left, and only those', async () => {
    const answer = (q: Query): Answer => {
      if (q.update) return { data: [{ id: 'x' }] };
      if (q.table === 'tournaments' && q.select?.includes('events!inner')) {
        return { data: { events: { status: 'running' } } };
      }
      return {
        data: [
          { id: 't-done', status: 'completed' },
          { id: 't-cut', status: 'completed' },
        ],
      };
    };
    // t-done has every bout fought (or only set-aside ones left); t-cut was completed mid-pools.
    const { service, writes } = harness(answer, (id) => ({ left: id === 't-cut' ? 6 : 0 }));

    await service.reopenUnfinishedOfEvent('ev-1');

    expect(writes().map((w) => w.filters[0])).toEqual([['eq', 'id', 't-cut']]);
  });
});
