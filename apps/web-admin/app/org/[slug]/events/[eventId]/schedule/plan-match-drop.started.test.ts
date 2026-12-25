import { describe, expect, it } from 'vitest';
import { respaceWaiting } from './block-geometry';
import { planMatchDrop, waitingRunDropAt, type PlannableMatch } from './plan-match-drop';
import { placeMultiWithShift } from './place-with-shift';

/**
 * A bout that has started keeps its place (ruling 1851): a drop pushes the bouts that wait,
 * and goes around the ones that have started. The server refuses the batch otherwise.
 */
const DAY = '2026-06-13';
const at = (hhmm: string) => `${DAY}T${hhmm}:00.000Z`;
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const clock = (m: number) =>
  `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

const bout = (id: string, hhmm: string | null, status = 'scheduled'): PlannableMatch => ({
  id,
  liceId: hhmm ? 'lice-a' : null,
  scheduledAt: hhmm ? at(hhmm) : null,
  durationMinutes: 10,
  status,
});

/** Drops an unplaced bout at a time: where it, and each bout it moves, end up. */
function drop(hhmm: string, matches: PlannableMatch[], gridEnd = '18:00') {
  const plan = planMatchDrop({
    matches,
    dropped: bout('dropped', null),
    targetLiceId: 'lice-a',
    dropAtMinutes: minutes(hhmm),
    day: DAY,
    tz: 'UTC',
    gridEndMinutes: minutes(gridEnd),
    minuteOf: (iso) => minutes(iso.slice(11, 16)),
  });
  return Object.fromEntries(plan.map((p) => [p.id, clock(p.atMinutes)]));
}

describe('a drop on a piste where bouts have started', () => {
  it.each(['running', 'paused', 'completed'])('lands after a %s bout, and leaves it', (status) => {
    expect(drop('10:00', [bout('a', '10:00', status)])).toEqual({ dropped: '10:10' });
  });

  it('lands after two in a row', () => {
    const matches = [bout('a', '10:00', 'completed'), bout('b', '10:10', 'running')];
    expect(drop('10:00', matches)).toEqual({ dropped: '10:20' });
  });

  it('pushes a waiting bout past one that has started', () => {
    // 'w' is pushed to 10:10, where 'x' is being fought.
    const matches = [bout('w', '10:00'), bout('x', '10:10', 'running'), bout('y', '10:20')];
    expect(drop('10:00', matches)).toEqual({ dropped: '10:00', w: '10:20', y: '10:30' });
  });

  it('never pushes a started one up, when the day is full below', () => {
    // 'w' has no room below, and goes up over 'a', which was fought. The server refuses that.
    const w = { ...bout('w', '17:50'), durationMinutes: 15 };
    expect(drop('17:50', [bout('a', '17:40', 'completed'), w])).toEqual({
      dropped: '17:50',
      w: '17:35',
    });
  });
});

describe('a Pool dropped on such a piste', () => {
  const item = (id: string, start: string, fixed = false) => ({
    id,
    at: minutes(start),
    length: 10,
    fixed,
  });
  const lay = (items: ReturnType<typeof item>[], hhmm: string, gridEnd = '18:00') =>
    Object.fromEntries(
      placeMultiWithShift({
        items,
        dropped: ['p1', 'p2'].map((id) => ({ id, at: 0, length: 10 })),
        dropAt: minutes(hhmm),
        gridEnd: minutes(gridEnd),
      }).items.map((i) => [i.id, clock(i.at)]),
    );

  it('is laid around the started bouts, its own included', () => {
    expect(lay([item('own', '10:10', true), item('w', '10:20')], '10:00')).toEqual({
      p1: '10:00',
      own: '10:10',
      p2: '10:20',
      w: '10:30',
    });
  });

  it('pushes a waiting bout past one that has started below the Pool', () => {
    expect(lay([item('w', '10:10'), item('x', '10:20', true)], '10:00')).toEqual({
      p1: '10:00',
      p2: '10:10',
      x: '10:20',
      w: '10:30',
    });
  });

  it('never moves one, when the day is full below', () => {
    expect(lay([item('own', '17:30', true), item('w', '17:40')], '17:40')).toMatchObject({
      own: '17:30',
      p1: '17:40',
    });
  });
});

describe('where the waiting bouts of a dragged run go', () => {
  const minuteOf = (iso: string) => minutes(iso.slice(11, 16));
  const run = [
    bout('a', '10:00', 'completed'),
    bout('b', '10:10', 'running'),
    bout('c', '10:20'),
    bout('d', '10:30'),
  ];
  const dropAt = (hhmm: string, targetLiceId: string, bouts = run) =>
    clock(waitingRunDropAt({ run: bouts, targetLiceId, atMinutes: minutes(hhmm), minuteOf }));

  it('30 minutes later with the run, on the piste where its started bouts stay', () => {
    expect(dropAt('10:30', 'lice-a')).toBe('10:50');
  });

  it('never before the started bouts they come after', () => {
    expect(dropAt('09:00', 'lice-a')).toBe('10:20');
  });

  it('to the drop, on another piste, and for a run that has not begun', () => {
    expect(dropAt('10:30', 'lice-b')).toBe('10:30');
    expect(dropAt('10:30', 'lice-a', run.slice(2))).toBe('10:30');
  });
});

describe('resizing a run that has begun', () => {
  const minuteOf = (iso: string) => minutes(iso.slice(11, 16));
  const placed = (id: string, start: string, liceId = 'lice-a', durationMinutes = 8) => ({
    id,
    liceId,
    startIso: at(start),
    durationMinutes,
  });
  const spread = (matches: ReturnType<typeof placed>[], started: string[], end: string) =>
    respaceWaiting({
      matches,
      startedIds: new Set(started),
      endSlot: minutes(end) / 5,
      minuteOf,
    }).map((m) => [m.id, m.liceId, clock(m.atMinutes)]);

  it('spreads the waiting bouts after the started ones, to the minute', () => {
    // 'b' ends at 10:16: the 10:15 row is not free.
    const run = [
      placed('a', '10:00'),
      placed('b', '10:08'),
      placed('c', '10:16'),
      placed('d', '10:24'),
    ];
    expect(spread(run, ['a', 'b'], '11:15')).toEqual([
      ['c', 'lice-a', '10:16'],
      ['d', 'lice-a', '10:45'],
    ]);
  });

  it('goes past a started bout that a longer run would reach', () => {
    const run = [
      placed('w1', '10:00', 'lice-a', 10),
      placed('w2', '10:10', 'lice-a', 10),
      placed('s', '10:20', 'lice-a', 10),
    ];
    // Spread to 10:30, 'w2' would start at 10:15 and run into 's'.
    expect(spread(run, ['s'], '10:30')).toEqual([
      ['w1', 'lice-a', '10:00'],
      ['w2', 'lice-a', '10:30'],
    ]);
  });

  it('puts no bout before a started one it comes after, however short the run is made', () => {
    const run = [
      placed('s1', '10:00', 'lice-a', 5),
      placed('w2', '10:05', 'lice-a', 5),
      placed('s3', '10:20', 'lice-a', 5),
      placed('w4', '10:25', 'lice-a', 5),
    ];
    expect(spread(run, ['s1', 's3'], '10:15')).toEqual([
      ['w2', 'lice-a', '10:05'],
      ['w4', 'lice-a', '10:25'],
    ]);
  });

  it('from the first that waits on each piste, and past a fought one in the middle', () => {
    const run = [
      placed('a', '10:00', 'lice-a', 30),
      placed('b', '10:30', 'lice-a', 10),
      placed('c', '10:10', 'lice-b', 10),
      placed('d', '10:30', 'lice-b', 10),
      placed('e', '10:50', 'lice-b', 10),
    ];
    expect(spread(run, ['a', 'd'], '10:50')).toEqual([
      ['b', 'lice-a', '10:30'],
      ['c', 'lice-b', '10:10'],
      ['e', 'lice-b', '10:40'],
    ]);
  });
});
