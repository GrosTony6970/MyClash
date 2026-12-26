import { describe, expect, it } from 'vitest';
import {
  landingPistes,
  planGroupDrop,
  type GroupDropArgs,
  type GroupMatch,
} from './plan-group-drop';

/** The board of 6 June 2026, from 08:00, on four pistes. Bouts are 5 minutes. */
const DAY = '2026-06-06';
const OPEN = Date.parse(`${DAY}T08:00:00.000Z`);
const iso = (minute: number) => new Date(OPEN + minute * 60_000).toISOString();

const bout = (
  id: string,
  liceId: string | null,
  minute: number | null,
  over: Partial<GroupMatch> = {},
): GroupMatch => ({
  id,
  liceId,
  scheduledAt: minute === null ? null : iso(minute),
  durationMinutes: 5,
  status: 'scheduled',
  poolId: 'pool-a',
  tournamentId: 'sabre',
  matchNumberLabel: id,
  ...over,
});
/** A bout of nobody's run. */
const other = (id: string, liceId: string, minute: number, over: Partial<GroupMatch> = {}) =>
  bout(id, liceId, minute, { poolId: 'pool-z', ...over });

function drop(
  run: GroupMatch[],
  to: [liceId: string, minute: number],
  others: GroupMatch[] = [],
  over: Partial<GroupDropArgs> = {},
) {
  const plan = planGroupDrop({
    matches: [...others, ...run],
    groupIds: new Set(run.map((m) => m.id)),
    targetLiceId: to[0],
    atMinutes: to[1],
    liceIds: ['l1', 'l2', 'l3', 'l4'],
    day: DAY,
    tz: 'UTC',
    gridEndMinutes: 720,
    minuteOf: (at) => (Date.parse(at) - OPEN) / 60_000,
    pauses: { gap: 1, restOf: () => 10 },
    ...over,
  });
  if (!plan) return null;
  const at = Object.fromEntries(plan.rows.map((r) => [r.id, `${r.liceId} ${r.atMinutes}`]));
  return { at, moved: plan.moved, group: [...plan.groupIds] };
}

/** Pool A as Generate laid it: a minute between two bouts, and ten more in the middle. */
const POOL = [
  bout('M1', 'l1', 60),
  bout('M2', 'l1', 66),
  bout('M3', 'l1', 82),
  bout('M4', 'l1', 88),
];

describe('a Pool that is on the board', () => {
  it('keeps its gaps and its rest when it is dragged later', () => {
    expect(drop(POOL, ['l1', 75])).toEqual({
      at: { M1: 'l1 75', M2: 'l1 81', M3: 'l1 97', M4: 'l1 103' },
      moved: true,
      group: ['M1', 'M2', 'M3', 'M4'],
    });
  });

  it('takes them to another piste, and pushes what is there past its end', () => {
    expect(drop(POOL, ['l3', 60], [other('X', 'l3', 70), other('Y', 'l3', 300)])?.at).toEqual({
      M1: 'l3 60',
      M2: 'l3 66',
      M3: 'l3 82',
      M4: 'l3 88',
      X: 'l3 93',
    });
  });

  it('says that nothing moved when it is dropped where it was', () => {
    expect(drop(POOL, ['l1', 60])?.moved).toBe(false);
  });

  it('goes on after its started bouts, with its rest, on its own piste', () => {
    const [m1, m2, m3, m4] = POOL as [GroupMatch, GroupMatch, GroupMatch, GroupMatch];
    const run = [{ ...m1, status: 'completed' }, { ...m2, status: 'running' }, m3, m4];
    // Its top is dropped 30 minutes later: so do the two that wait.
    expect(drop(run, ['l1', 90])?.at).toEqual({ M3: 'l1 112', M4: 'l1 118' });
    // On another piste they go alone, from the drop.
    expect(drop(run, ['l2', 90])?.at).toEqual({ M3: 'l2 90', M4: 'l2 96' });
  });

  it('keeps its shape across a bout that is over in its middle, on its own piste', () => {
    const [m1, m2, m3, m4] = POOL as [GroupMatch, GroupMatch, GroupMatch, GroupMatch];
    const run = [m1, { ...m2, status: 'completed' }, m3, m4];
    expect(drop(run, ['l1', 60])).toMatchObject({
      at: { M1: 'l1 60', M3: 'l1 82', M4: 'l1 88' },
      moved: false,
    });
    expect(drop(run, ['l1', 90])?.at).toEqual({ M1: 'l1 90', M3: 'l1 112', M4: 'l1 118' });
  });

  it('starts at the drop when its started bouts are on a piste it does not go to', () => {
    const run = [
      bout('M1', 'l1', 60, { status: 'completed' }),
      bout('M2', 'l1', 66, { status: 'completed' }),
      bout('M3', 'l2', 90),
      bout('M4', 'l2', 96),
    ];
    expect(drop(run, ['l3', 90])?.at).toEqual({ M3: 'l3 90', M4: 'l3 96' });
    expect(drop(run, ['l2', 90])?.moved).toBe(false);
    // The run window sends it back to the first piste: its top is then the top of the whole run.
    expect(drop(run, ['l1', 60], [], { onOneLice: true })?.at).toEqual({
      M3: 'l1 90',
      M4: 'l1 96',
    });
  });

  it('leaves behind the time of a bout that is over in its middle', () => {
    // A withdrawal: M2 is over, on paper, between two bouts to fight.
    const [m1, m2, m3] = POOL as [GroupMatch, GroupMatch, GroupMatch];
    const run = [m1, { ...m2, status: 'completed' }, m3];
    // 65 to 66 and 71 to 82 were idle: twelve minutes, without the five of M2.
    expect(drop(run, ['l2', 60])?.at).toEqual({ M1: 'l2 60', M3: 'l2 77' });
  });

  it('is null when every bout has started', () => {
    expect(drop([bout('M1', 'l1', 60, { status: 'running' })], ['l2', 60])).toBeNull();
  });
});

describe('landingPistes', () => {
  const board = ['l1', 'l2', 'l3', 'l4'];
  const lands = (from: string[], target: string) => [
    ...landingPistes(new Set(from), target, board).values(),
  ];

  it('keeps the run as wide as it is, with its holes, and on the board', () => {
    expect(lands(['l1', 'l2'], 'l2')).toEqual(['l2', 'l3']);
    expect(lands(['l3', 'l1'], 'l2')).toEqual(['l4', 'l2']);
    expect(lands(['l1', 'l2'], 'l4')).toEqual(['l3', 'l4']);
  });

  it('is the target alone for a run of one piste, or one partly off the screen', () => {
    expect(lands(['l1'], 'l4')).toEqual(['l4']);
    expect(lands(['hidden'], 'l4')).toEqual(['l4']);
    expect(lands(['l1', 'hidden'], 'l4')).toEqual(['l4', 'l4']);
  });
});

describe('a round on several pistes', () => {
  const bracket = { poolId: null };
  const QUARTERS = [
    bout('Q1', 'l1', 60, bracket),
    bout('Q2', 'l2', 60, bracket),
    bout('Q3', 'l1', 66, bracket),
    bout('Q4', 'l2', 70, bracket),
  ];

  it('moves as it stands: its left piste to the drop, the other beside it', () => {
    expect(drop(QUARTERS, ['l3', 90])?.at).toEqual({
      Q1: 'l3 90',
      Q3: 'l3 96',
      Q2: 'l4 90',
      Q4: 'l4 100',
    });
  });

  it('stays on the board when it is dropped too far right', () => {
    expect(drop(QUARTERS, ['l4', 60])?.at).toMatchObject({ Q1: 'l3 60', Q2: 'l4 60' });
  });

  it('keeps a piste that starts later than the other', () => {
    const late = QUARTERS.map((m) => (m.liceId === 'l2' ? { ...m, scheduledAt: iso(80) } : m));
    const at = drop(late.slice(0, 2), ['l1', 100])?.at;
    expect(at).toEqual({ Q1: 'l1 100', Q2: 'l2 120' });
  });

  it('keeps both pistes where they are around a started bout of one of them', () => {
    const [q1, ...rest] = QUARTERS as [GroupMatch, ...GroupMatch[]];
    const run = [{ ...q1, scheduledAt: iso(50), status: 'completed' }, ...rest];
    expect(drop(run, ['l1', 50])?.moved).toBe(false);
    // Without it, the first of the three that wait starts at the drop.
    expect(drop(run, ['l3', 100])?.at).toEqual({ Q2: 'l4 100', Q3: 'l3 106', Q4: 'l4 110' });
  });

  it('pushes the neighbours of each piste apart', () => {
    const others = [other('X', 'l3', 92), other('Y', 'l4', 200)];
    expect(drop(QUARTERS, ['l3', 90], others)?.at).toMatchObject({ X: 'l3 101' });
  });

  it('goes to one piste when the run window asks for one, in its order and with the gap', () => {
    expect(drop(QUARTERS, ['l1', 60], [], { onOneLice: true })?.at).toEqual({
      Q1: 'l1 60',
      Q2: 'l1 66',
      Q3: 'l1 72',
      Q4: 'l1 78',
    });
  });

  it('goes to one piste when one of its pistes is not on screen', () => {
    expect(drop(QUARTERS, ['l3', 60], [], { liceIds: ['l1', 'l3', 'l4'] })?.at).toEqual({
      Q1: 'l3 60',
      Q2: 'l3 66',
      Q3: 'l3 72',
      Q4: 'l3 78',
    });
  });
});

describe('a Pool dropped for the first time', () => {
  const waiting = (n: number, over: Partial<GroupMatch> = {}) =>
    Array.from({ length: n }, (_, i) => bout(`M${i + 1}`, null, null, over));

  it("takes the gap of the planner's sheet, and its rest in the middle", () => {
    // Listed out of order: M10 after M2.
    expect(drop([...waiting(4)].reverse(), ['l2', 60])?.at).toEqual({
      M1: 'l2 60',
      M2: 'l2 66',
      M3: 'l2 82',
      M4: 'l2 88',
    });
  });

  it('rests in the middle of the whole Pool when some of it is over', () => {
    const six = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6'];
    const run = (over: number, waitingOn: (i: number) => string) =>
      six.map((id, i) =>
        i < over
          ? bout(id, 'l1', 60 + i * 6, { status: 'completed' })
          : bout(id, waitingOn(i), 90 + i * 6),
      );
    const onOne = { onOneLice: true };
    // M1 is over: M2, M3, then the rest, then M4.
    const twoPistes = (i: number) => (i % 2 === 0 ? 'l2' : 'l3');
    expect(drop(run(1, twoPistes), ['l4', 100], [], onOne)?.at).toEqual({
      M2: 'l4 100',
      M3: 'l4 106',
      M4: 'l4 122',
      M5: 'l4 128',
      M6: 'l4 134',
    });
    // The first half is over: the rest was before M4.
    expect(drop(run(3, twoPistes), ['l4', 100], [], onOne)?.at).toEqual({
      M4: 'l4 100',
      M5: 'l4 106',
      M6: 'l4 112',
    });
  });

  it('rests as long as its Tournament says, and not at all for a bracket round', () => {
    const pauses = { gap: 0, restOf: (id: string) => (id === 'sabre' ? 3 : 0) };
    expect(drop(waiting(2), ['l2', 60], [], { pauses })?.at).toEqual({ M1: 'l2 60', M2: 'l2 68' });
    const round = waiting(2, { poolId: null });
    expect(drop(round, ['l2', 60], [], { pauses })?.at).toEqual({ M1: 'l2 60', M2: 'l2 65' });
  });

  it('is laid whole when only some of its bouts are on the board', () => {
    const run = [bout('M1', 'l1', 60), ...waiting(3).slice(1)];
    expect(drop(run, ['l1', 60])?.at).toEqual({ M1: 'l1 60', M2: 'l1 76', M3: 'l1 82' });
  });
});
