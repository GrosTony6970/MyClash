/**
 * What a draw of a pool round sends to `write_pool_round` (0353), and what it does when the answer is lost
 * (ruling 1089; `draw-round.service.ts`, `pool-round-writes.ts`).
 *
 * Marie draws round 2 again. Léa asked to correct a hit of a bout of the old draw, and her request goes with
 * it. The database saves the new draw, and the answer is lost. The same call is sent again, with the same id:
 * the function answers `done`, and Léa and the Fighters are told, once. That the function does write once is
 * proved on a real database (`scripts/lib/pool-round-again-probe.mjs`).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { maskAuditPayload } from '../../../common/audit-log';
import { LOST, LOST_AT_COMMIT, lostOf } from '../../../common/testing/failing-call';
import { lastFunctionParams } from '../../../common/testing/migration-function';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import type { ChainResult } from '../../../common/testing/supabase-chain';
import { tellRoundDrawnLater } from '../../notifications/event-handlers/pool-round-notice';
import { ASK, DRAWN_AT, T, codeOf, preparedPool, world, type World } from './draw-round.fixtures';

// A lost answer is asked for again after a few seconds: no test sleeps.
vi.mock('../../../common/pause', () => ({ pause: vi.fn(async () => undefined) }));
vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));

const MARIE = 'a0000000-0000-4000-8000-000000000001';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LEAS = [{ id: 'req-1', requested_by_user_id: 'u-9' }];
const AGAIN = { ...ASK, again: { drawnAt: DRAWN_AT } };

beforeEach(() => {
  quietFailedCalls();
  vi.mocked(tellRoundDrawnLater).mockClear();
});

/** Round 2 drawn already; the writes answered from `answers`, in order. */
function drawn(...answers: Array<string | ChainResult>) {
  const w = world({ round2: { drawn_at: DRAWN_AT }, answers });
  const calls = () => w.supabase.rpc.mock.calls;
  return {
    ...w,
    again: () => w.service.drawRound(T, 2, AGAIN, MARIE),
    /** The arguments of each send of the write. */
    sent: () => calls().flatMap(([name, args]) => (name === 'write_pool_round' ? [args!] : [])),
    /** The functions called after the last send of the write. */
    after: () => {
      const names = calls().map(([name]) => name);
      return names.slice(names.lastIndexOf('write_pool_round') + 1);
    },
  };
}

const faultOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => null,
    (cause: unknown) => (cause as Error).message,
  );

describe('the draw of a pool round: the one call it sends (0353)', () => {
  it("names the function's own parameters, the actor and an id among them", async () => {
    const w = drawn();
    await w.again();

    const [args, ...more] = w.sent();
    expect(more).toEqual([]);
    expect(Object.keys(args!)).toEqual(lastFunctionParams('write_pool_round'));
    expect(args).toEqual({
      p_phase: 'r2',
      p_seen_drawn_at: DRAWN_AT,
      p_discard: 0,
      p_match_rules: 'copy-1',
      p_writes: expect.objectContaining({ plannedBouts: ['b1'] }),
      p_draw: expect.objectContaining({ how: 'balanced', field: ['ann', 'ben'] }),
      p_write: expect.stringMatching(UUID),
      p_actor: MARIE,
    });
  });

  // JSON drops an undefined key, and PostgREST then finds no function of these names.
  it('nobody named: the actor is null, never left out', async () => {
    const w = world();
    await w.service.drawRound(T, 2, ASK);
    const [, args] = w.supabase.rpc.mock.calls.find(([name]) => name === 'write_pool_round')!;
    expect(args).toHaveProperty('p_actor', null);
  });

  // The function writes the line itself, so `insertAuditLog` no longer masks it.
  it.each<[string, World, object]>([
    ['one level', {}, ASK],
    [
      'two levels, at random, a tie picked',
      {
        kind: 'team',
        level: true,
        tiers: { lower: null },
        prepared: [preparedPool(2, 'upper'), preparedPool(3, 'lower')],
      },
      { ...ASK, how: 'random', tiePicks: [['cleo']] },
    ],
  ])('the history line holds nothing the masker would change: %s', async (_what, over, ask) => {
    const w = world(over);
    await w.service.drawRound(T, 2, ask as typeof ASK, MARIE);

    const { draw } = w.writes[0]!;
    const line = { round: 2, again: false, ...draw };
    expect(maskAuditPayload(line)).toEqual(line);
    // Ids, numbers, yes or no, and how: a new field is looked at here before it reaches the history.
    expect(Object.keys(draw!).filter((key) => key !== 'tiers')).toEqual([
      'how',
      'keepMetApart',
      'keepClubsApart',
      'seed',
      'field',
      'tiePicks',
      'repeatedBouts',
    ]);
    // One line, the write's own: the API adds none.
    expect(w.supabase.writes).toEqual([]);
  });
});

describe('the answer of the draw is lost (ruling 1089)', () => {
  it.each([
    ['cut at the commit', LOST_AT_COMMIT],
    ['cut before the answer', LOST],
  ])('%s: the same call again, then Léa and the Fighters are told, once', async (_what, lost) => {
    const w = drawn(lost, 'done');

    expect(await w.again()).toMatchObject({ phaseId: 'r2', round: 2, fighters: 2 });

    const [first, second, ...more] = w.sent();
    expect(second).toEqual(first);
    expect(more).toEqual([]);
    expect(w.frozen.pendingEditsOf.mock.calls).toEqual([[['b1']]]);
    expect(w.frozen.recordDeletedWithBouts.mock.calls).toEqual([[LEAS, MARIE]]);
    expect(w.after()).toEqual(['stamp_match_rules']);
    expect(vi.mocked(tellRoundDrawnLater).mock.calls.map(([, phase]) => phase)).toEqual(['r2']);
  });

  it('a first draw too', async () => {
    const w = world({ answers: [LOST_AT_COMMIT, 'done'] });

    expect(await w.service.drawRound(T, 2, ASK, MARIE)).toMatchObject({ fighters: 2 });

    expect(w.writes).toHaveLength(2);
    expect(tellRoundDrawnLater).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['stale', 'stale'],
    ['ended by Postgres in a deadlock', { data: null, error: { code: '40P01', message: '' } }],
  ])('a plan %s is made again under a new id', async (_what, answer) => {
    const w = drawn(answer, LOST_AT_COMMIT, 'done');

    await w.again();

    const [first, second, third] = w.sent().map((args) => args['p_write']);
    expect(second).toMatch(UUID);
    expect(second).not.toBe(first);
    expect(third).toBe(second);
  });

  it('every answer lost: a fault, five sends, and nobody is told', async () => {
    const w = drawn(...Array.from({ length: 5 }, () => LOST));

    expect(await faultOf(w.again())).toBe(lostOf('the call of write_pool_round'));

    expect(w.sent()).toHaveLength(5);
    expect(w.frozen.recordDeletedWithBouts).not.toHaveBeenCalled();
    expect(tellRoundDrawnLater).not.toHaveBeenCalled();
  });

  // Ours may have landed first, and gone with theirs: we cannot know, so we tell nobody.
  it('another organiser drew between two tries: "drawn meanwhile", and nobody is told by us', async () => {
    const w = drawn(LOST_AT_COMMIT, 'already_drawn');

    expect(await codeOf(w.again())).toEqual({
      code: 'round_already_drawn',
      message: 'Pool round 2 was drawn meanwhile: read the round again.',
    });

    expect(w.sent()).toHaveLength(2);
    expect(w.after()).toEqual([]);
    expect(w.frozen.recordDeletedWithBouts).not.toHaveBeenCalled();
    expect(tellRoundDrawnLater).not.toHaveBeenCalled();
  });

  it('an answer is an answer: a refusal, or a statement ended by its time limit, is sent once', async () => {
    const refused = drawn('already_drawn');
    expect((await codeOf(refused.again())).code).toBe('round_already_drawn');
    const ended = drawn({ data: null, error: { code: '57014', message: '' } });
    expect(await faultOf(ended.again())).toContain('the call of write_pool_round');

    for (const w of [refused, ended]) {
      expect(w.sent()).toHaveLength(1);
      expect(w.frozen.recordDeletedWithBouts).not.toHaveBeenCalled();
    }
    expect(tellRoundDrawnLater).not.toHaveBeenCalled();
  });
});
