import { describe, expect, it } from 'vitest';
import {
  blockKeyOf,
  blockSpans,
  busyBlocks,
  clashPairs,
  covers,
  eliminationEnd,
  endWithBlock,
  type BracketBout,
  type OwnBout,
  type SpanBout,
} from './busy-blocks';

const at = (iso: string) => Date.parse(iso);

/**
 * Léa's Longsword bracket (operator, 2026-11-23): she is busy from its start until she is out.
 * She is out once she lost and has nothing left to fight in it; a semi-final loser goes on to
 * the bronze match, written into it the moment the result is saved.
 */
const bout = (over: Partial<BracketBout>): BracketBout => ({
  status: 'completed',
  outcome: 'win',
  scheduledAt: '2027-05-22T14:00:00.000Z',
  durationMinutes: 10,
  fallbackEndsAt: null,
  ...over,
});

describe('when a bracket ends for a fighter', () => {
  it('ends at the planned end of the bout she lost, when nothing is left for her', () => {
    const quarter = bout({ scheduledAt: '2027-05-22T14:00:00.000Z' });
    const semi = bout({ scheduledAt: '2027-05-22T15:00:00.000Z', outcome: 'loss' });
    expect(eliminationEnd([quarter, semi])).toBe('2027-05-22T15:10:00.000Z');
  });

  it('does not end while a bout of hers is still to fight: the bronze match after a semi-final', () => {
    const semi = bout({ outcome: 'loss' });
    const bronze = bout({
      scheduledAt: '2027-05-22T16:00:00.000Z',
      status: 'scheduled',
      outcome: null,
    });
    expect(eliminationEnd([semi, bronze])).toBeNull();
  });

  it.each(['running', 'paused'])('does not end while a bout of hers is %s', (status) => {
    expect(eliminationEnd([bout({ outcome: 'loss' }), bout({ status, outcome: null })])).toBeNull();
  });

  it('does not end while she has lost nothing', () => {
    expect(
      eliminationEnd([bout({}), bout({ scheduledAt: '2027-05-22T15:00:00.000Z' })]),
    ).toBeNull();
  });

  it('does not end on a completed bout with no winner: a draw keeps her in', () => {
    expect(eliminationEnd([bout({ outcome: 'draw' })])).toBeNull();
  });

  it('ends at the last loss: a double-elimination fighter loses twice', () => {
    const winners = bout({ outcome: 'loss', scheduledAt: '2027-05-22T14:00:00.000Z' });
    const losers = bout({ outcome: 'loss', scheduledAt: '2027-05-22T16:00:00.000Z' });
    expect(eliminationEnd([losers, winners])).toBe('2027-05-22T16:10:00.000Z');
  });

  it("takes the bout's fallback end when it has no length", () => {
    const lost = bout({
      outcome: 'loss',
      durationMinutes: null,
      fallbackEndsAt: '2027-05-22T14:20:00.000Z',
    });
    expect(eliminationEnd([lost])).toBe('2027-05-22T14:20:00.000Z');
  });

  it('keeps the whole bracket (null) when the lost bout has no known end', () => {
    expect(eliminationEnd([bout({ outcome: 'loss', durationMinutes: null })])).toBeNull();
  });

  it('ends at her last bout, not at her loss: the bronze match she won after the semi-final', () => {
    const semi = bout({ outcome: 'loss', scheduledAt: '2027-05-22T15:00:00.000Z' });
    const bronze = bout({ outcome: 'win', scheduledAt: '2027-05-22T16:00:00.000Z' });
    expect(eliminationEnd([semi, bronze])).toBe('2027-05-22T16:10:00.000Z');
  });

  it('keeps the whole bracket (null) when a bout she won after her loss has no known end', () => {
    const semi = bout({ outcome: 'loss', scheduledAt: '2027-05-22T15:00:00.000Z' });
    const bronze = bout({ scheduledAt: '2027-05-22T16:00:00.000Z', durationMinutes: null });
    expect(eliminationEnd([semi, bronze])).toBeNull();
  });

  it('reads a voided bout as neither a loss nor a bout to fight', () => {
    const voided = bout({ status: 'voided', outcome: null });
    expect(eliminationEnd([voided, bout({ outcome: 'loss' })])).toBe('2027-05-22T14:10:00.000Z');
  });
});

describe('endWithBlock', () => {
  const saturday = { startMs: at('2027-05-22T07:00:00Z'), endMs: at('2027-05-22T10:00:00Z') };
  const sunday = { startMs: at('2027-05-23T07:00:00Z'), endMs: at('2027-05-23T08:00:00Z') };
  const pool = { startMs: at('2027-05-22T07:00:00Z'), endMs: at('2027-05-22T09:33:00Z') };

  it("stretches a Pool that ends before its bar to the bar's end", () => {
    expect(endWithBlock(pool, [saturday])).toBe(saturday.endMs);
  });

  it('keeps the end of a bout that runs past its bar', () => {
    const late = { ...pool, endMs: at('2027-05-22T10:20:00Z') };
    expect(endWithBlock(late, [saturday])).toBe(late.endMs);
  });

  it('ignores a bar the Pool does not overlap: Saturday is not stretched to Sunday', () => {
    expect(endWithBlock(pool, [sunday])).toBe(pool.endMs);
    expect(endWithBlock(pool, [saturday, sunday])).toBe(saturday.endMs);
  });
});

describe('blockKeyOf', () => {
  it('keys a Pool bout by its Pool, and a bracket or Swiss bout by its phase', () => {
    expect(blockKeyOf({ poolId: 'p1', phaseId: 'ph-pool', phase: 'pool' })).toBe('pool-p1');
    expect(blockKeyOf({ poolId: null, phaseId: 'ph-b', phase: 'bracket' })).toBe('phase-ph-b');
    expect(blockKeyOf({ poolId: null, phaseId: 'ph-s', phase: 'swiss' })).toBe('phase-ph-s');
  });

  it('names no block for a bout that names neither', () => {
    expect(blockKeyOf({ poolId: null, phaseId: 'ph', phase: 'pool' })).toBeUndefined();
    expect(blockKeyOf({ poolId: null, phaseId: null, phase: 'bracket' })).toBeUndefined();
    expect(blockKeyOf({ poolId: null })).toBeUndefined();
  });
});

/**
 * Pool 1 · Longsword Open runs on pistes 1 and 2 from 13:30. Anna fights at 13:30 and 14:40;
 * the other bouts are other fighters'. The Pool bar runs 13:00 to 15:30.
 */
const poolBout = (start: string, end: string | null, over: Partial<SpanBout> = {}): SpanBout => ({
  blockKey: 'pool-p1',
  poolId: 'p1',
  status: 'scheduled',
  startMs: at(start),
  endMs: end === null ? null : at(end),
  ...over,
});
const POOL_1 = [
  poolBout('2027-05-22T13:30:00Z', '2027-05-22T13:40:00Z'),
  poolBout('2027-05-22T13:30:00Z', '2027-05-22T13:40:00Z'),
  poolBout('2027-05-22T14:50:00Z', '2027-05-22T15:00:00Z'),
  poolBout('2027-05-22T14:40:00Z', '2027-05-22T14:50:00Z'),
];
const NO_BARS = new Map<string, never[]>();

describe('blockSpans', () => {
  it('spans a block from its first placed bout to the end of its last, whoever fights', () => {
    expect(blockSpans(POOL_1, NO_BARS)).toEqual(
      new Map([
        ['pool-p1', { startMs: at('2027-05-22T13:30:00Z'), endMs: at('2027-05-22T15:00:00Z') }],
      ]),
    );
  });

  it('stretches a Pool only by a bar it overlaps', () => {
    const bar = { startMs: at('2027-05-22T13:00:00Z'), endMs: at('2027-05-22T15:30:00Z') };
    const sunday = { startMs: at('2027-05-23T13:00:00Z'), endMs: at('2027-05-23T18:00:00Z') };
    expect(blockSpans(POOL_1, new Map([['p1', [bar, sunday]]])).get('pool-p1')?.endMs).toBe(
      bar.endMs,
    );
    expect(blockSpans(POOL_1, new Map([['p1', [sunday]]])).get('pool-p1')?.endMs).toBe(
      at('2027-05-22T15:00:00Z'),
    );
  });

  it("never stretches a phase by a Pool's bar", () => {
    const swiss = POOL_1.map((b) => ({ ...b, blockKey: 'phase-s', poolId: null }));
    const bar = { startMs: at('2027-05-22T13:00:00Z'), endMs: at('2027-05-22T18:00:00Z') };
    expect(blockSpans(swiss, new Map([['p1', [bar]]])).get('phase-s')?.endMs).toBe(
      at('2027-05-22T15:00:00Z'),
    );
  });

  it('skips a voided bout: a replayed slot keeps one beside its live bout', () => {
    const voided = poolBout('2027-05-22T16:00:00Z', '2027-05-22T16:10:00Z', { status: 'voided' });
    expect(blockSpans([...POOL_1, voided], NO_BARS).get('pool-p1')?.endMs).toBe(
      at('2027-05-22T15:00:00Z'),
    );
    expect(blockSpans([voided], NO_BARS).has('pool-p1')).toBe(false);
  });

  it('ignores an unplaced bout, and has no span when nothing is placed', () => {
    const unplaced = { ...poolBout('2027-05-22T09:00:00Z', null), startMs: null };
    expect(blockSpans([...POOL_1, unplaced], NO_BARS).get('pool-p1')).toEqual({
      startMs: at('2027-05-22T13:30:00Z'),
      endMs: at('2027-05-22T15:00:00Z'),
    });
    expect(blockSpans([unplaced], NO_BARS).get('pool-p1')).toEqual({ startMs: null, endMs: null });
  });

  it('keeps the start and knows no end when a placed bout has no known end', () => {
    const endless = poolBout('2027-05-22T14:00:00Z', null);
    expect(blockSpans([...POOL_1, endless], NO_BARS).get('pool-p1')).toEqual({
      startMs: at('2027-05-22T13:30:00Z'),
      endMs: null,
    });
  });
});

describe('busyBlocks', () => {
  const spans = new Map([
    ['pool-p1', { startMs: at('2027-05-22T13:30:00Z'), endMs: at('2027-05-22T15:00:00Z') }],
    ['phase-b', { startMs: at('2027-05-22T09:00:00Z'), endMs: at('2027-05-22T18:00:00Z') }],
  ]);
  const own = (over: Partial<OwnBout>): OwnBout => ({
    ...bout({ status: 'scheduled', outcome: null }),
    poolId: null,
    phaseId: 'b',
    phase: 'bracket',
    ...over,
  });
  const lost = own({ status: 'completed', outcome: 'loss', scheduledAt: '2027-05-22T11:00:00Z' });

  it('is busy for each block she holds a bout in, for its whole span, in the order met', () => {
    const busy = busyBlocks(
      [
        own({ poolId: 'p1', phase: 'pool' }),
        own({}),
        own({ poolId: 'p1', phase: 'pool', scheduledAt: '2027-05-22T14:40:00Z' }),
      ],
      spans,
    );
    expect([...busy]).toEqual([
      ['pool-p1', spans.get('pool-p1')],
      ['phase-b', spans.get('phase-b')],
    ]);
  });

  it('cuts a bracket at the end of the latest bout she lost with nothing left to fight', () => {
    const won = own({ status: 'completed', outcome: 'win', scheduledAt: '2027-05-22T10:00:00Z' });
    expect(busyBlocks([won, lost], spans).get('phase-b')).toEqual({
      startMs: at('2027-05-22T09:00:00Z'),
      endMs: at('2027-05-22T11:10:00Z'),
    });
  });

  it('keeps the whole bracket while a bout of hers is pending: the bronze match', () => {
    const bronze = own({ scheduledAt: '2027-05-22T16:00:00Z' });
    expect(busyBlocks([lost, bronze], spans).get('phase-b')).toEqual(spans.get('phase-b'));
  });

  it('keeps the whole bracket after a completed bout with no winner: a draw', () => {
    const drawn = own({ status: 'completed', outcome: 'draw' });
    expect(busyBlocks([drawn], spans).get('phase-b')).toEqual(spans.get('phase-b'));
  });

  it('never cuts a Swiss phase or a Pool short: nobody is out of one', () => {
    const swissLoss = { ...lost, phase: 'swiss' as const };
    const poolLoss = { ...lost, poolId: 'p1', phase: 'pool' as const };
    const busy = busyBlocks([swissLoss, poolLoss], spans);
    expect(busy.get('phase-b')).toEqual(spans.get('phase-b'));
    expect(busy.get('pool-p1')).toEqual(spans.get('pool-p1'));
  });

  it('is not in a block whose only bout of hers is voided', () => {
    const voided = own({ poolId: 'p1', phase: 'pool', status: 'voided' });
    expect(busyBlocks([voided, own({})], spans).has('pool-p1')).toBe(false);
  });

  it('is busy with no known time for a block with no span', () => {
    expect(busyBlocks([own({ phaseId: 'x' })], spans).get('phase-x')).toEqual({
      startMs: null,
      endMs: null,
    });
  });

  // Ruling 1275: Anna fought Lyon's won quarter-final; Ben fought the lost semi-final.
  describe("her team's bouts she did not fight", () => {
    const quarter = own({
      status: 'completed',
      outcome: 'win',
      scheduledAt: '2027-05-22T10:00:00Z',
    });

    it('put her out of the bracket with her team, whoever fought the loss', () => {
      expect(busyBlocks([quarter], spans, [lost]).get('phase-b')).toEqual({
        startMs: at('2027-05-22T09:00:00Z'),
        endMs: at('2027-05-22T11:10:00Z'),
      });
      // Without them, her won quarter-final leaves her in to the end.
      expect(busyBlocks([quarter], spans).get('phase-b')).toEqual(spans.get('phase-b'));
    });

    it('keep her in while her team has a bout to fight there', () => {
      const bronze = own({ scheduledAt: '2027-05-22T16:00:00Z' });
      expect(busyBlocks([quarter], spans, [lost, bronze]).get('phase-b')).toEqual(
        spans.get('phase-b'),
      );
    });

    it('never add a block: she is in one she holds a bout in', () => {
      expect([...busyBlocks([], spans, [lost]).keys()]).toEqual([]);
      const elsewhere = own({ ...lost, phaseId: 'x' });
      expect([...busyBlocks([quarter], spans, [elsewhere]).keys()]).toEqual(['phase-b']);
      expect(busyBlocks([quarter], spans, [elsewhere]).get('phase-b')).toEqual(
        spans.get('phase-b'),
      );
    });
  });
});

describe('covers and clashPairs', () => {
  const item = (start: string, end: string, over: { blockOf?: string; spanOf?: string } = {}) => ({
    startMs: at(start),
    endMs: at(end),
    ...over,
  });
  const span = item('2027-05-22T13:30:00Z', '2027-05-22T15:00:00Z', { spanOf: 'pool-p1' });
  const piste1 = item('2027-05-22T13:30:00Z', '2027-05-22T13:40:00Z', { blockOf: 'pool-p1' });
  const piste2 = item('2027-05-22T13:30:00Z', '2027-05-22T13:40:00Z', { blockOf: 'pool-p1' });

  it('a span covers its own bouts, and nothing else', () => {
    expect(covers(span, piste1)).toBe(true);
    expect(covers(piste1, span)).toBe(false);
    expect(covers(span, { ...piste1, blockOf: 'pool-p2' })).toBe(false);
    expect(covers(piste1, piste2)).toBe(false);
  });

  it('a span never meets its own bouts', () => {
    expect(clashPairs([span, piste1])).toEqual([]);
    expect(clashPairs([piste1, span])).toEqual([]);
  });

  it('two bouts of one Pool on two pistes still meet', () => {
    expect(clashPairs([piste1, piste2])).toEqual([[piste1, piste2]]);
  });

  it("meets another block's bout that overlaps the span, half-open, in input order", () => {
    const lyon = item('2027-05-22T14:10:00Z', '2027-05-22T14:25:00Z', { blockOf: 'pool-p9' });
    const after = item('2027-05-22T15:00:00Z', '2027-05-22T15:10:00Z');
    expect(clashPairs([span, lyon, after])).toEqual([[span, lyon]]);
  });
});
