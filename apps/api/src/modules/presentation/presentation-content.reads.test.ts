import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  BLUE,
  CHLOE,
  contentOf,
  final,
  FINAL,
  MET,
  person,
  profile,
  RED,
  shown,
} from './presentation-content.fixtures';

/**
 * The reads behind what the big screen says (ruling 1826): one that fails takes its own part away and
 * no more, and one set of them answers all who ask.
 */

const reported = vi.hoisted(() => vi.fn());
vi.mock('../../common/observability/sentry', () => ({ captureApiException: reported }));

beforeEach(() => {
  vi.useFakeTimers();
  reported.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a part that cannot be read is left out, and the rest is said', () => {
  const { hemaRank: _rank, ...noRank } = RED;
  const { medals: _medals, ...noMedals } = RED;
  const { winRate: _rate, ...noCareer } = noMedals;
  const { boutsWon: _won, ...noBouts } = RED;
  const { hemaRank: _r, text: _t, ...bare } = noCareer;
  type World = ReturnType<typeof contentOf>;
  const LOST = new Error('connection to db.internal lost');

  it.each<[string, (world: World) => unknown, object, object | null, string]>([
    [
      'the ranks',
      (world) => world.ratings.resolveWeaponRatings.mockRejectedValueOnce(LOST),
      noRank,
      MET,
      'the HEMA Ratings ranks (Error): no code',
    ],
    [
      'the career',
      (world) => world.fighters.getCareerForFighter.mockRejectedValueOnce(LOST),
      noCareer,
      MET,
      'the career (Error): no code',
    ],
    [
      'the medals written on the profile',
      (world) => world.fighters.manualMedalsOf.mockRejectedValueOnce(LOST),
      noMedals,
      MET,
      'the medals (Error): no code',
    ],
    [
      'the meetings',
      (world) => world.headToHead.ofBout.mockRejectedValueOnce(LOST),
      RED,
      null,
      'the past meetings (Error): no code',
    ],
    [
      'the bouts of the Tournament',
      (world) => failCall(world.db.from, { table: 'matches', verb: 'select', nth: 2 }),
      noBouts,
      MET,
      'the bouts of the two in this Tournament (the read of matches: connection_failure (08006)): no code',
    ],
    [
      'which profiles are open: nothing of a profile is said',
      (world) => failCall(world.db.from, { table: 'global_persons', verb: 'select' }),
      { ...bare, text: null },
      MET,
      'the profiles the public can open (Error): no code',
    ],
  ])('%s', async (_name, fail, red, met, said) => {
    quietFailedCalls();
    const world = contentOf();
    fail(world);

    const answer = shown(await world.service.ofBout(FINAL));

    expect(answer.red).toStrictEqual(red);
    expect(answer.met).toEqual(met);
    expect(answer.blue).toMatchObject({ familyName: 'Marchand' });
    // Logged and reported in our own words, once.
    expect(reported.mock.calls.map(([error]) => (error as Error).message)).toEqual([said]);
    expect(reported.mock.calls[0]?.[1]).toEqual({ door: 'matches/presentation' });

    // And not kept: the next who asks has it.
    expect(await world.service.ofBout(FINAL)).toStrictEqual({
      shown: true,
      red: RED,
      blue: BLUE,
      met: MET,
    });
  });

  it('the bout’s own read is no such part: a fault, with none of the database’s words', async () => {
    quietFailedCalls();
    const { service, db } = contentOf();
    failCall(db.from, { table: 'matches', verb: 'select' });
    await expect(service.ofBout(FINAL)).rejects.toThrow(
      'the read of matches: connection_failure (08006)',
    );
  });
});

describe('one set of numbers for all who ask', () => {
  const reads = ({ fighters, headToHead, ratings }: ReturnType<typeof contentOf>) => [
    fighters.getCareerForFighter.mock.calls.length,
    fighters.manualMedalsOf.mock.calls.length,
    headToHead.ofBout.mock.calls.length,
    ratings.resolveWeaponRatings.mock.calls.length,
  ];
  const ONCE = [2, 2, 1, 1];
  /** The rank is kept for longer: `presentation-numbers.kept.test.ts`. */
  const TWICE = [4, 4, 2, 1];

  it('three TVs that ask at once share one', async () => {
    const world = contentOf();
    const answers = await Promise.all([1, 2, 3].map(() => world.service.ofBout(FINAL)));
    expect(answers[2]).toStrictEqual(answers[0]);
    expect(reads(world)).toEqual(ONCE);
  });

  // The door takes an id in any mix of cases, and Postgres reads them all as one bout.
  it('one bout has one set, however its address is written', async () => {
    const world = contentOf();
    const from = world.db.from.getMockImplementation()!;
    world.db.from.mockImplementation((table) => {
      const chain = from(table);
      const eq = chain.eq.getMockImplementation() as (...args: unknown[]) => unknown;
      chain.eq.mockImplementation((column: unknown, value: unknown) =>
        eq(column, String(value).toLowerCase()),
      );
      return chain;
    });
    for (const spelt of [FINAL, FINAL.toUpperCase(), 'm-FiNaL']) {
      expect(shown(await world.service.ofBout(spelt)).red).toStrictEqual(RED);
    }
    expect(reads(world)).toEqual(ONCE);
    // Nor does the spelling go on to the read of the meetings, which shares by it too.
    expect(world.headToHead.ofBout.mock.calls).toEqual([[FINAL]]);
  });

  it('is kept for 15 seconds, then read again', async () => {
    const world = contentOf();
    await world.service.ofBout(FINAL);
    vi.advanceTimersByTime(14_999);
    await world.service.ofBout(FINAL);
    expect(reads(world)).toEqual(ONCE);
    vi.advanceTimersByTime(1);
    await world.service.ofBout(FINAL);
    expect(reads(world)).toEqual(TWICE);
  });

  it('a press moves the bout’s row, and reads nothing again', async () => {
    const world = contentOf();
    await world.service.ofBout(FINAL);
    world.correct({ updated_at: '2026-12-27T16:00:05Z', presentation_step: 2 });
    await world.service.ofBout(FINAL);
    expect(reads(world)).toEqual(ONCE);
  });

  it('a text changed at the last moment shows at once', async () => {
    const world = contentOf();
    await world.service.ofBout(FINAL);
    world.correct({
      red: { id: 'reg-anna', persons: person({ presentation_text: 'Champion 2025.' }) },
    });
    expect(shown(await world.service.ofBout(FINAL)).red).toStrictEqual({
      ...RED,
      text: 'Champion 2025.',
    });
    expect(reads(world)).toEqual(ONCE);
  });

  // The entry stays; the organiser linked the wrong profile to it, and puts it right.
  it('another profile on the same entry is read at once', async () => {
    const world = contentOf();
    await world.service.ofBout(FINAL);
    world.correct({ red: { id: 'reg-anna', persons: person({ global_persons: profile(CHLOE) }) } });
    const { red } = shown(await world.service.ofBout(FINAL));
    for (const number of ['hemaRank', 'medals', 'winRate']) expect(red).not.toHaveProperty(number);
  });

  it('and so is another weapon of the Tournament', async () => {
    const world = contentOf();
    await world.service.ofBout(FINAL);
    const phases = final()['phases'] as { tournaments: object };
    world.correct({
      phases: { ...phases, tournaments: { ...phases.tournaments, weapon: 'Sabre' } },
    });
    await world.service.ofBout(FINAL);
    expect(world.ratings.resolveWeaponRatings.mock.calls.map(([, , weapons]) => weapons)).toEqual([
      ['Longsword'],
      ['Sabre'],
    ]);
  });

  it('a corrected side is read at once: never a new name over the old numbers', async () => {
    const world = contentOf();
    await world.service.ofBout(FINAL);
    world.correct({
      red_registration_id: 'reg-bruno',
      red: {
        id: 'reg-bruno',
        persons: person({ given_name: 'Bruno', family_name: 'Élan', global_persons: null }),
      },
    });
    const { red } = shown(await world.service.ofBout(FINAL));
    expect(red).toMatchObject({ familyName: 'Élan', boutsWon: { won: 1, fought: 2 } });
    expect(red).not.toHaveProperty('hemaRank');
  });
});
