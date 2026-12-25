import { beforeEach, describe, expect, it } from 'vitest';
import {
  EVENT,
  POOL,
  iso,
  makeService,
  placed,
  placement,
  row,
  tables,
} from './schedule-run.fixtures';

/**
 * The run window on a Pool that has begun: the bouts fought stay, and the ones that wait move with the
 * run's start, or are laid at the new length from where they are (ruling 1851, which replaces
 * the ruling of September, "bouts already fought move with the rest").
 */
describe('the run window on a Pool that has begun', () => {
  beforeEach(() => placement.placeMatches.mockClear());

  const pool = { pool_id: POOL };
  const fought = { ...pool, status: 'completed' };
  /** Two fought at 09:00 and 09:06, two waiting at 09:12 and 09:18. */
  const RUN = [
    row('b1', 'lice-1', '09:00:00', fought),
    row('b2', 'lice-1', '09:06:00', fought),
    row('b3', 'lice-1', '09:12:00', pool),
    row('b4', 'lice-1', '09:18:00', pool),
  ];
  /** Saves the run of all these bouts: where each one laid goes. */
  async function save(rows: typeof RUN, body: object, sheet: Record<string, unknown> = {}) {
    const { service } = makeService(tables(rows, sheet));
    const matchIds = rows.map((r) => r.id);
    const answer = await service.saveRun(EVENT, { matchIds, ...body } as never, 'user-1');
    const laid = placed().map((p) => [p['matchId'], (p['scheduledAt'] as string).slice(11, 16)]);
    return { answer, laid };
  }

  it('moves the waiting bouts by as much as the start of the run', async () => {
    const { answer, laid } = await save(RUN, { startAt: iso('09:30:00') });
    expect(laid).toEqual([
      ['b3', '09:42'],
      ['b4', '09:48'],
    ]);
    expect(answer).toEqual({ placed: 2 });
  });

  it('lays them at a typed length from the first that waits', async () => {
    const { laid } = await save(
      RUN,
      { startAt: iso('09:00:00'), plannedDurationOverrideMinutes: 8 },
      { matchGapSeconds: 0, minRestMinutes: 0 },
    );
    expect(laid).toEqual([
      ['b3', '09:12'],
      ['b4', '09:20'],
    ]);
  });

  it.each([
    // Six bouts rest after the third: b1 fought, so after two that wait.
    [1, ['09:06', '09:14', '09:37', '09:45', '09:53']],
    // Four fought: the rest is behind them.
    [4, ['09:24', '09:32']],
  ])('keeps the rest in the middle of the Pool, with %i fought', async (done, expected) => {
    const six = Array.from({ length: 6 }, (_, i) =>
      row(
        `b${i + 1}`,
        'lice-1',
        `09:${String(i * 6).padStart(2, '0')}:00`,
        i < done ? fought : pool,
      ),
    );
    const { laid } = await save(
      six,
      { startAt: iso('09:00:00'), plannedDurationOverrideMinutes: 8 },
      { matchGapSeconds: 0, minRestMinutes: 15 },
    );
    expect(laid.map(([, time]) => time)).toEqual(expected);
  });

  describe('with a fought bout in the middle (a Fighter withdrew)', () => {
    // b1 fought, b2 waits, b3 fought, b4 waits. Bouts of ten minutes, by the sheet.
    const MIXED = [
      row('b1', 'lice-1', '10:00:00', fought),
      row('b2', 'lice-1', '10:10:00', pool),
      row('b3', 'lice-1', '10:20:00', fought),
      row('b4', 'lice-1', '10:30:00', pool),
    ];
    const sheet = { poolMatchDurationMinutes: 10, matchGapSeconds: 0, minRestMinutes: 0 };

    it.each([
      ['a later start', { startAt: iso('10:10:00') }, ['10:30', '10:40']],
      // The first is pushed past b3, and pushes the second.
      ['a start a little later', { startAt: iso('10:05:00') }, ['10:30', '10:40']],
      [
        'a longer bout',
        { startAt: iso('10:00:00'), plannedDurationOverrideMinutes: 12 },
        ['10:30', '10:42'],
      ],
      [
        'a shorter bout',
        { startAt: iso('10:00:00'), plannedDurationOverrideMinutes: 8 },
        ['10:10', '10:30'],
      ],
      // Two of them would fit before b3: the second still comes after it.
      [
        'a much shorter bout',
        { startAt: iso('10:00:00'), plannedDurationOverrideMinutes: 4 },
        ['10:10', '10:30'],
      ],
    ])('lays the others around it: %s', async (_, body, expected) => {
      const { laid } = await save(MIXED, body, sheet);
      expect(laid.map(([, time]) => time)).toEqual(expected);
    });
  });

  it('stops an earlier start at the fought bout each one comes after', async () => {
    const { laid } = await save(
      [
        row('b1', 'lice-1', '10:00:00', fought),
        row('b2', 'lice-1', '10:15:00', pool),
        row('b3', 'lice-1', '10:30:00', fought),
        row('b4', 'lice-1', '10:45:00', pool),
      ],
      { startAt: iso('09:00:00') },
      { poolMatchDurationMinutes: 10, matchGapSeconds: 0, minRestMinutes: 0 },
    );
    expect(laid).toEqual([
      ['b2', '10:10'],
      ['b4', '10:40'],
    ]);
  });

  it('refuses a new start that moves nothing, since the fought bouts stay', async () => {
    const sheet = { poolMatchDurationMinutes: 6 };
    await expect(save(RUN, { startAt: iso('08:00:00') }, sheet)).rejects.toMatchObject({
      response: { code: 'bout_started', count: 2 },
    });
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });

  it('keeps the rest after the third of six, when the last ones were lost by a withdrawal', async () => {
    const six = Array.from({ length: 6 }, (_, i) =>
      row(
        `b${i + 1}`,
        'lice-1',
        `10:${String(i * 10).padStart(2, '0')}:00`,
        i === 0 || i > 3 ? fought : pool,
      ),
    );
    const { laid } = await save(
      six,
      { startAt: iso('10:00:00'), plannedDurationOverrideMinutes: 6 },
      { poolMatchDurationMinutes: 6, matchGapSeconds: 0, minRestMinutes: 15 },
    );
    // The rest is over at 10:37. b5 (10:40) and b6 (10:50) leave no six minutes before 10:56.
    expect(laid.map(([, time]) => time)).toEqual(['10:10', '10:16', '10:56']);
  });

  it('goes on from its first waiting bout on a piste where none has started', async () => {
    // The Pool's rest was dragged to piste 2 after two bouts on piste 1.
    const { laid } = await save(
      [
        row('b1', 'lice-1', '10:00:00', fought),
        row('b2', 'lice-1', '10:10:00', fought),
        row('b3', 'lice-2', '10:20:00', pool),
        row('b4', 'lice-2', '10:30:00', pool),
      ],
      { startAt: iso('10:00:00'), plannedDurationOverrideMinutes: 12 },
      { matchGapSeconds: 0, minRestMinutes: 0 },
    );
    expect(laid).toEqual([
      ['b3', '10:20'],
      ['b4', '10:32'],
    ]);
  });

  it('refuses a run that is all started, by the code, and places nothing', async () => {
    const over = RUN.map((r) => ({ ...r, status: 'completed' }));
    await expect(save(over, { startAt: iso('09:30:00') })).rejects.toMatchObject({
      response: { code: 'bout_started', count: 4 },
    });
    expect(placement.placeMatches).not.toHaveBeenCalled();
  });
});
