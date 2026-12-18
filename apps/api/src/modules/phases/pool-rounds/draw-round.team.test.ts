/**
 * Draw pool round 2 of a team Tournament, and a round drawn at random (`draw-round.service.ts`;
 * slice 6, rulings 1427, 1428, 1429, 1436). Round 1 is over: teams Ann, Ben, Cleo and Dan, best
 * first, in Pool 1; Ann and Ben met. The format sends 2 on.
 */
import type * as Crypto from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type * as Scheduling from '@myclash/rules/scheduling';
import { drawRound } from '@myclash/rules/scheduling';
import { selectsFor } from '../../../common/testing/supabase-chain';
import { ASK, DRAWN_AT, T, preparedPool, world } from './draw-round.fixtures';

vi.mock('../../notifications/event-handlers/pool-round-notice', () => ({
  seatWordsOf: vi.fn(async () => new Map()),
  tellRoundDrawnLater: vi.fn(),
}));
// A new draw's seed: 7.
vi.mock('node:crypto', async (original) => ({
  ...(await original<typeof Crypto>()),
  randomInt: vi.fn(() => 7),
}));
// The real draw, watched: what the service hands it.
vi.mock('@myclash/rules/scheduling', async (original) => {
  const real = await original<typeof Scheduling>();
  return { ...real, drawRound: vi.fn(real.drawRound) };
});

const AGAIN = { again: { drawnAt: DRAWN_AT } };
const drawnAgain = (stored: Record<string, unknown>, kind?: 'team') =>
  world({ kind, round2: { drawn_at: DRAWN_AT }, stored });

/** The 409 body of a refused draw. */
const refusalOf = async (promise: Promise<unknown>) => {
  const error = await promise.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse() as { code: string; message: string };
};

describe('a tie at the cut, in the words of the kind', () => {
  it('teams are level: the message says teams', async () => {
    const team = await refusalOf(world({ kind: 'team', level: true }).service.drawRound(T, 2, ASK));
    expect(team).toMatchObject({
      code: 'tie_at_cut',
      message: 'Teams are level at the last place that goes on: pick who goes on first.',
    });
  });

  it('Fighters are level: the message still says Fighters', async () => {
    const fighters = await refusalOf(world({ level: true }).service.drawRound(T, 2, ASK));
    expect(fighters.message).toBe(
      'Fighters are level at the last place that goes on: pick who goes on first.',
    );
  });
});

describe('the draw of round 2 of a team Tournament (ruling 1427)', () => {
  it('seats the teams that go on, never one out since round 1', async () => {
    const { service, writes } = world({ kind: 'team', out: ['ben'] });
    expect(await service.drawRound(T, 2, ASK, 'u-1')).toMatchObject({ fighters: 2 });
    const { writes: plan, draw } = writes[0]!;
    expect(plan.pools[0]!.members!.sort()).toEqual(['ann', 'cleo']);
    expect(draw).toMatchObject({ field: ['ann', 'cleo'] });
  });

  it('keeps apart teams that met: it reads the team sides of round 1', async () => {
    const { service, writes, supabase } = world({ kind: 'team' });
    await service.drawRound(T, 2, ASK, 'u-1');
    expect(writes[0]!.draw).toMatchObject({ repeatedBouts: 1 });
    expect(selectsFor(supabase.from, 'matches')).toContain('id, red_team_id, blue_team_id');
  });

  it('reads no club for a team', async () => {
    const { service, supabase } = world({ kind: 'team' });
    await service.drawRound(T, 2, ASK, 'u-1');
    expect(selectsFor(supabase.from, 'registrations')).toEqual([]);
  });
});

describe('a round drawn at random (rulings 1428, 1429)', () => {
  it('reaches the draw and is stored with its seed', async () => {
    const { service, writes } = world();
    await service.drawRound(T, 2, { ...ASK, how: 'random' }, 'u-1');
    expect(writes[0]!.draw).toMatchObject({ how: 'random', seed: 7 });
  });
});

describe('a team round with levels drawn at random (slice 6 part 2)', () => {
  it('shuffles inside each level: the Upper teams in the Upper Pool, the Lower in the Lower', async () => {
    const { service, writes } = world({
      kind: 'team',
      tiers: { lower: null },
      prepared: [preparedPool(2, 'upper'), preparedPool(3, 'lower')],
    });
    await service.drawRound(T, 2, { ...ASK, how: 'random' }, 'u-1');
    const { writes: plan, draw } = writes[0]!;
    expect(plan.pools.map((pool) => [pool.tier, [...pool.members!].sort()])).toEqual([
      ['upper', ['ann', 'ben']],
      ['lower', ['cleo', 'dan']],
    ]);
    expect(draw).toMatchObject({
      how: 'random',
      tiers: { upper: ['ann', 'ben'], lower: ['cleo', 'dan'] },
    });
  });
});

describe('"Draw again" keeps the shuffle of a round drawn at random (ruling 1436)', () => {
  it('random drawn again at random: the stored seed', async () => {
    const { service, writes } = drawnAgain({ how: 'random', seed: 42 }, 'team');
    await service.drawRound(T, 2, { ...ASK, how: 'random', ...AGAIN }, 'u-1');
    expect(writes[0]!.draw).toMatchObject({ how: 'random', seed: 42 });
  });

  it('another way on either side: a new seed', async () => {
    const fromRandom = drawnAgain({ how: 'random', seed: 42 });
    await fromRandom.service.drawRound(T, 2, { ...ASK, ...AGAIN }, 'u-1');
    expect(fromRandom.writes[0]!.draw).toMatchObject({ how: 'balanced', seed: 7 });
    const toRandom = drawnAgain({ how: 'balanced', seed: 42 });
    await toRandom.service.drawRound(T, 2, { ...ASK, how: 'random', ...AGAIN }, 'u-1');
    expect(toRandom.writes[0]!.draw).toMatchObject({ how: 'random', seed: 7 });
  });

  it('balanced drawn again balanced: a new seed, as an individual round always had', async () => {
    const { service, writes } = drawnAgain({ how: 'balanced', seed: 42 });
    await service.drawRound(T, 2, { ...ASK, ...AGAIN }, 'u-1');
    expect(writes[0]!.draw).toMatchObject({ how: 'balanced', seed: 7 });
  });

  it('the field drawn before reaches the deal, so those who stay keep their slot', async () => {
    const { service } = drawnAgain({ how: 'random', seed: 42, field: ['ann', 'dan'] }, 'team');
    vi.mocked(drawRound).mockClear();
    await service.drawRound(T, 2, { ...ASK, how: 'random', ...AGAIN }, 'u-1');
    expect(vi.mocked(drawRound).mock.calls[0]?.[0]).toMatchObject({
      how: 'random',
      seed: 42,
      previous: ['ann', 'dan'],
    });
  });

  it('a first draw at random: a new seed, whatever is stored', async () => {
    const { service, writes } = world({ stored: { how: 'random', seed: 42 } });
    await service.drawRound(T, 2, { ...ASK, how: 'random' }, 'u-1');
    expect(writes[0]!.draw).toMatchObject({ seed: 7 });
  });
});
