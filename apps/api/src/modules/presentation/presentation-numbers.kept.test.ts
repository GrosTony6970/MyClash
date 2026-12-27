import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queriedTables } from '../../common/testing/supabase-chain';
import {
  ANNA,
  contentOf,
  FINAL,
  MET,
  rankingWith,
  RED,
  shown,
} from './presentation-content.fixtures';

/**
 * What the big screen keeps of the numbers, and for how long. Anna and Chloé were both in `t-2022`, Anna
 * alone in `t-2023` and `t-2024`; `t-today` is the final's own Tournament, not decided yet.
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

const SECONDS = 1000;
const MINUTES = 60 * SECONDS;
type World = ReturnType<typeof contentOf>;
const ask = async ({ service }: World) => shown(await service.ofBout(FINAL));
/** How often each Tournament was ranked. */
const ranked = ({ placements }: World) => {
  const times: Record<string, number> = {};
  for (const [id] of placements.getTournamentPlacements.mock.calls)
    times[id] = (times[id] ?? 0) + 1;
  return times;
};
const readsOf = (world: World, name: string) =>
  queriedTables(world.db.from).filter((table) => table === name).length;

describe('the final ranking of a decided Tournament', () => {
  it('is read once for the two Fighters who were in it, and kept for 10 minutes', async () => {
    const world = contentOf();
    await ask(world);
    const once = { 't-2022': 1, 't-2023': 1, 't-2024': 1 };
    expect(ranked(world)).toMatchObject(once);

    vi.advanceTimersByTime(9 * MINUTES);
    expect((await ask(world)).red).toStrictEqual(RED);
    expect(ranked(world)).toMatchObject(once);
    // The career itself was read again: its win rate is the profile's.
    expect(world.fighters.getCareerForFighter).toHaveBeenCalledTimes(4);

    vi.advanceTimersByTime(MINUTES);
    await ask(world);
    expect(ranked(world)).toMatchObject({ 't-2022': 2, 't-2023': 2, 't-2024': 2 });
  });

  it('one that is not decided is asked again at each fill: a new medal shows at once', async () => {
    const world = contentOf();
    expect((await ask(world)).red).toMatchObject({ medals: 3 });
    world.rankings['t-today'] = rankingWith({ [ANNA]: 1 });
    vi.advanceTimersByTime(15 * SECONDS);
    expect((await ask(world)).red).toMatchObject({ medals: 4 });
  });

  it('one that fails takes the medals away and no more, is reported, and is not kept', async () => {
    const world = contentOf();
    const read = world.placements.getTournamentPlacements.getMockImplementation()!;
    world.placements.getTournamentPlacements.mockImplementation((id) =>
      id === 't-2023' ? Promise.reject(new Error('lost')) : read(id),
    );
    const { medals: _medals, ...noMedals } = RED;

    expect((await ask(world)).red).toStrictEqual(noMedals);
    expect(reported.mock.calls.map(([error]) => (error as Error).message)).toEqual([
      'the ranking of a Tournament (Error): no code',
    ]);

    world.placements.getTournamentPlacements.mockImplementation(read);
    expect((await ask(world)).red).toStrictEqual(RED);
    expect(ranked(world)).toMatchObject({ 't-2022': 1, 't-2023': 2 });
  });
});

describe('the HEMA Ratings rank', () => {
  it('one look at the ratings serves both Fighters, for 10 minutes', async () => {
    const world = contentOf();
    await ask(world);
    vi.advanceTimersByTime(9 * MINUTES);
    expect((await ask(world)).red).toMatchObject({ hemaRank: 112 });
    expect(world.ratings.resolveWeaponRatings).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(MINUTES);
    await ask(world);
    expect(world.ratings.resolveWeaponRatings).toHaveBeenCalledTimes(2);
  });

  it('is not kept when the ratings could not be read', async () => {
    const world = contentOf();
    world.ratings.resolveWeaponRatings.mockRejectedValueOnce(new Error('lost'));
    expect((await ask(world)).red).not.toHaveProperty('hemaRank');
    expect((await ask(world)).red).toMatchObject({ hemaRank: 112 });
  });
});

describe('each part is kept apart', () => {
  it('one that keeps failing does not make the others be read again', async () => {
    const world = contentOf();
    world.headToHead.ofBout.mockRejectedValue(new Error('lost'));
    for (let asked = 0; asked < 3; asked += 1) expect((await ask(world)).met).toBeNull();

    expect(world.headToHead.ofBout).toHaveBeenCalledTimes(3);
    expect(world.fighters.getCareerForFighter).toHaveBeenCalledTimes(2);
    expect(world.fighters.manualMedalsOf).toHaveBeenCalledTimes(2);
    expect(world.ratings.resolveWeaponRatings).toHaveBeenCalledTimes(1);
    // The bout itself at each ask, and the bouts of the day once.
    expect(readsOf(world, 'matches')).toBe(4);
  });

  it('who the public can open is asked at each fill, whatever is kept for longer', async () => {
    const world = contentOf();
    await ask(world);
    const once = readsOf(world, 'global_persons');
    await ask(world);
    expect(readsOf(world, 'global_persons')).toBe(once);

    // Anna's page is closed since: nothing that is kept says her numbers.
    world.closeProfile(ANNA);
    vi.advanceTimersByTime(15 * SECONDS);
    const { red, met } = await ask(world);
    expect(red).toMatchObject({ familyName: 'Verdier', text: null });
    for (const number of ['hemaRank', 'medals', 'winRate']) expect(red).not.toHaveProperty(number);
    expect(met).toEqual(MET);
  });
});
