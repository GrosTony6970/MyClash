import { describe, expect, it } from 'vitest';
import {
  aggregateReferee,
  fightGroup,
  fightHeaderEnd,
  partitionAtBars,
  phaseEndKey,
  refereeAssignmentKey,
  scheduleWorkshops,
} from './schedule-model';
import type { RefereeSlot, WorkshopEnrollment, WorkshopTeachingSession } from './types';

describe('scheduleWorkshops', () => {
  const session = (id: string) => ({
    workshopSlug: `w-${id}`,
    workshopName: `Workshop ${id}`,
    sessionStart: '2027-05-22T14:00:00Z',
    sessionEnd: '2027-05-22T16:00:00Z',
    location: 'Hall C',
  });
  const taught = (id: string, sessionCancelled = false): WorkshopTeachingSession => ({
    sessionId: id,
    ...session(id),
    sessionCancelled,
  });
  const booked = (id: string, over: Partial<WorkshopEnrollment> = {}): WorkshopEnrollment => ({
    workshopId: id,
    ...session(id),
    status: 'confirmed',
    sessionCancelled: false,
    instructorNames: ['Jean Dupont'],
    ...over,
  });

  it('says of each session whether she teaches it or attends it', () => {
    const rows = scheduleWorkshops({
      teaching: [taught('s-teach')],
      workshops: [booked('s-seat'), booked('s-wait', { status: 'waitlisted' })],
    });
    expect(rows.map((r) => [r.key, r.role, r.waitlisted, r.instructorNames])).toEqual([
      ['ws-s-teach', 'teaching', false, []],
      ['ws-s-seat', 'attending', false, ['Jean Dupont']],
      ['ws-s-wait', 'attending', true, ['Jean Dupont']],
    ]);
  });

  it('shows a session she teaches and booked once, as taught; her booking of another run stays', () => {
    const rows = scheduleWorkshops({
      teaching: [taught('s-sat')],
      workshops: [booked('s-sat'), booked('s-sun')],
    });
    expect(rows.map((r) => [r.key, r.role])).toEqual([
      ['ws-s-sat', 'teaching'],
      ['ws-s-sun', 'attending'],
    ]);
  });

  it('keeps a cancelled session taught, marked; reads an older cached copy as attending only', () => {
    expect(scheduleWorkshops({ teaching: [taught('s-off', true)], workshops: [] })).toEqual([
      expect.objectContaining({ role: 'teaching', sessionCancelled: true }),
    ]);
    // A copy cached before the API sent `teaching` or `instructorNames`.
    const old = { ...booked('s-old'), instructorNames: undefined, sessionCancelled: undefined };
    expect(scheduleWorkshops({ workshops: [old] })).toEqual([
      expect.objectContaining({
        role: 'attending',
        sessionCancelled: false,
        instructorNames: [],
      }),
    ]);
    // Hidden by privacy: both null.
    expect(scheduleWorkshops({ teaching: null, workshops: null })).toEqual([]);
  });
});

describe('fightGroup', () => {
  // Saturday's Pool bouts and Sunday's elimination bout of one Tournament both read
  // "Longsword Open" (operator, 2026-11-27).
  const WORDS: Record<string, string> = {
    'publicApp.me.schedule.poolsBlock': 'Pools',
    'publicApp.me.schedule.eliminationBlock': 'Elimination',
    'publicApp.me.hub.kindSwiss': 'Swiss',
    'publicApp.me.hub.competing': 'Competing',
  };
  const t = (key: string) => WORDS[key] ?? `[${key}]`;
  const open = (phase: 'pool' | 'bracket' | 'swiss' | null) => ({
    tournamentName: 'Longsword Open',
    phase,
  });

  it('names the phase in the title, and puts each phase in its own group', () => {
    const groups = (['pool', 'bracket', 'swiss'] as const).map((p) => fightGroup(open(p), t));
    expect(groups.map((g) => g.title)).toEqual([
      'Longsword Open · Pools',
      'Longsword Open · Elimination',
      'Longsword Open · Swiss',
    ]);
    expect(new Set(groups.map((g) => g.key)).size).toBe(3);
  });

  it('keeps the bare Tournament title for a bout with no phase', () => {
    expect(fightGroup(open(null), t).title).toBe('Longsword Open');
    expect(fightGroup({ tournamentName: null, phase: null }, t).title).toBe('Competing');
  });

  it('puts a later pool round in its own group, with its round (0313)', () => {
    const words = (key: string, params?: Record<string, string | number>) =>
      key === 'publicApp.me.schedule.poolRoundBlock' ? `Pools, round ${params?.['round']}` : t(key);
    const first = fightGroup({ ...open('pool'), poolRound: 1 }, words);
    const second = fightGroup({ ...open('pool'), poolRound: 2 }, words);
    expect(second.title).toBe('Longsword Open · Pools, round 2');
    expect(second.key).not.toBe(first.key);
    // A phone's copy of before the rounds sends no round: round 1's group, as before.
    expect(fightGroup(open('pool'), words)).toEqual(first);
  });
});

describe('phaseEndKey', () => {
  it("keys a Pools bar by its round, and reads no round as round 1 (a phone's old copy)", () => {
    expect(phaseEndKey('t-1', 'pool', undefined)).toBe(phaseEndKey('t-1', 'pool', 1));
    expect(phaseEndKey('t-1', 'pool', null)).toBe(phaseEndKey('t-1', 'pool', 1));
    expect(phaseEndKey('t-1', 'pool', 2)).not.toBe(phaseEndKey('t-1', 'pool', 1));
    expect(phaseEndKey('t-1', 'bracket', 2)).toBe(phaseEndKey('t-1', 'bracket', 1));
  });
});

function slot(over: Partial<RefereeSlot>): RefereeSlot {
  return {
    // Its own render key, like each referee_assignments row.
    id: `ra-${over.matchId ?? 'm'}`,
    matchId: 'm',
    roundCode: '',
    scheduledAt: null,
    startsAt: null,
    endsAt: null,
    role: 'ref',
    poolName: null,
    poolId: null,
    tournamentName: 'Longsword Open',
    tournamentSlug: 'lsw',
    liceName: null,
    matchKind: null,
    roundToken: null,
    swissRound: null,
    bracketSlotId: null,
    skillName: 'Director',
    skillColor: 'blue',
    poolMatchCount: null,
    ...over,
  };
}

describe('refereeAssignmentKey', () => {
  it('groups pool matches by pool id', () => {
    const a = slot({ matchId: '1', matchKind: 'pool', poolId: 'p1' });
    const b = slot({ matchId: '2', matchKind: 'pool', poolId: 'p1' });
    const c = slot({ matchId: '3', matchKind: 'pool', poolId: 'p2' });
    expect(refereeAssignmentKey(a)).toBe(refereeAssignmentKey(b));
    expect(refereeAssignmentKey(a)).not.toBe(refereeAssignmentKey(c));
  });

  it('groups Swiss matches by ROUND, not into one bucket per tournament', () => {
    // The whole point: a referee working rounds 1 and 3 has two separate duties
    // at two separate times, and the old key collapsed them into one card.
    const r1a = slot({ matchId: '1', matchKind: 'swiss', swissRound: 1 });
    const r1b = slot({ matchId: '2', matchKind: 'swiss', swissRound: 1 });
    const r3 = slot({ matchId: '3', matchKind: 'swiss', swissRound: 3 });
    expect(refereeAssignmentKey(r1a)).toBe(refereeAssignmentKey(r1b));
    expect(refereeAssignmentKey(r1a)).not.toBe(refereeAssignmentKey(r3));
  });

  it('groups bracket matches by tier, separating rounds', () => {
    const r16 = slot({
      matchId: '1',
      matchKind: 'bracket',
      roundToken: 'R16',
      bracketSlotId: 's1',
    });
    const r16b = slot({
      matchId: '2',
      matchKind: 'bracket',
      roundToken: 'R16',
      bracketSlotId: 's2',
    });
    const qf = slot({ matchId: '3', matchKind: 'bracket', roundToken: 'QF', bracketSlotId: 's3' });
    expect(refereeAssignmentKey(r16)).toBe(refereeAssignmentKey(r16b));
    expect(refereeAssignmentKey(r16)).not.toBe(refereeAssignmentKey(qf));
  });
});

describe('aggregateReferee', () => {
  it('folds a whole pool into one card with a match count', () => {
    // 8-minute bouts, given out of order: neither the first nor the last row holds
    // the earliest start or the latest end, and the latest start plus five minutes
    // is not the end either.
    const slots = [
      ['09:22', '09:30'],
      ['09:00', '09:08'],
      ['09:44', '09:52'],
      ['09:30', '09:38'],
    ].map(([start, end], i) =>
      slot({
        matchId: `m${i}`,
        matchKind: 'pool',
        poolId: 'p1',
        poolName: 'Pool 4',
        scheduledAt: `2027-05-22T${start}:00Z`,
        startsAt: `2027-05-22T${start}:00.000Z`,
        endsAt: `2027-05-22T${end}:00.000Z`,
        liceName: i === 1 ? 'Lice 4' : null,
      }),
    );
    const [agg] = aggregateReferee(slots);
    expect(agg).toBeDefined();
    expect(agg!.count).toBe(4);
    expect(agg!.poolName).toBe('Pool 4');
    // Representative lice is picked from whichever match carries one.
    expect(agg!.liceName).toBe('Lice 4');
    // Window spans the earliest start to the latest end the API sent.
    expect(agg!.startIso).toBe('2027-05-22T09:00:00.000Z');
    expect(agg!.endMs).toBe(new Date('2027-05-22T09:52:00Z').getTime());
  });

  it("keeps a placed duty's start, and gives it no end, when the API could not work its window out", () => {
    // A failed read of the duty's Matches answers null for both ends, while the
    // Match's own time still arrives: the card stays on its day instead of "TBD",
    // and no length is invented for its end.
    const [agg] = aggregateReferee([
      slot({ matchId: 'm1', matchKind: 'pool', poolId: 'p1', scheduledAt: '2027-05-22T10:00:00Z' }),
    ]);
    expect(agg!.startMs).toBe(Date.parse('2027-05-22T10:00:00Z'));
    expect(agg!.endMs).toBeNull();
  });

  it('gives a card no end while any placed duty in it has none, however late the others end', () => {
    // The API could not read the sheet: the 09:22 duty had no next bout to end at,
    // and it may be the one that runs last — not the 09:44 duty that ends at 09:52.
    const [agg] = aggregateReferee(
      [
        ['09:00', '2027-05-22T09:08:00.000Z'],
        ['09:22', null],
        ['09:44', '2027-05-22T09:52:00.000Z'],
      ].map(([start, endsAt], i) =>
        slot({
          matchId: `m${i}`,
          matchKind: 'pool',
          poolId: 'p1',
          scheduledAt: `2027-05-22T${start}:00Z`,
          startsAt: `2027-05-22T${start}:00.000Z`,
          endsAt,
        }),
      ),
    );
    expect(agg!.startMs).toBe(Date.parse('2027-05-22T09:00:00Z'));
    expect(agg!.endMs).toBeNull();
  });

  it('derives a pool-scoped card window from the startsAt/endsAt the API works out', () => {
    // A pool "Déclarant" duty covers no single Match (scheduledAt null): its
    // window is the one the API works out from the Pool's placed Matches, so the
    // schedule can place it on the right day.
    const [agg] = aggregateReferee([
      slot({
        matchId: '',
        matchKind: 'pool',
        poolId: 'p1',
        poolName: 'Pool 1',
        liceName: 'Lice 1',
        scheduledAt: null,
        startsAt: '2027-05-22T13:00:00Z',
        endsAt: '2027-05-22T15:34:00Z',
        poolMatchCount: 15,
      }),
    ]);
    expect(agg).toBeDefined();
    expect(agg!.poolName).toBe('Pool 1');
    expect(agg!.liceName).toBe('Lice 1');
    expect(agg!.startIso).toBe('2027-05-22T13:00:00.000Z');
    expect(agg!.startMs).toBe(new Date('2027-05-22T13:00:00Z').getTime());
    expect(agg!.endMs).toBe(new Date('2027-05-22T15:34:00Z').getTime());
    // The card shows the pool's real bout count, not the single assignment row.
    expect(agg!.count).toBe(15);
  });

  it('keeps distinct pools / tiers as separate cards', () => {
    const slots = [
      slot({ matchId: '1', matchKind: 'pool', poolId: 'p1' }),
      slot({ matchId: '2', matchKind: 'pool', poolId: 'p2' }),
      slot({ matchId: '3', matchKind: 'bracket', roundToken: 'F', bracketSlotId: 's1' }),
    ];
    expect(aggregateReferee(slots)).toHaveLength(3);
  });
});

describe('fightHeaderEnd', () => {
  const BLOCK_END = Date.parse('2027-05-22T11:30:00Z');
  const bout = (hhmm: string, durationMinutes: number | null) => ({
    scheduledAt: `2027-05-22T${hhmm}:00Z`,
    durationMinutes,
  });

  it('ends at the block when the bout ends before it', () => {
    expect(fightHeaderEnd(bout('11:05', 5), BLOCK_END)).toBe(BLOCK_END);
  });

  it('ends at the bout when the bout was moved past its block', () => {
    expect(fightHeaderEnd(bout('11:40', 5), BLOCK_END)).toBe(Date.parse('2027-05-22T11:45:00Z'));
  });

  it("ends at the bout's own planned end when there is no block", () => {
    expect(fightHeaderEnd(bout('11:05', 8), null)).toBe(Date.parse('2027-05-22T11:13:00Z'));
  });

  it('counts a bout whose length is unknown as ending at its start', () => {
    expect(fightHeaderEnd(bout('11:40', null), BLOCK_END)).toBe(Date.parse('2027-05-22T11:40:00Z'));
    expect(fightHeaderEnd(bout('11:05', null), null)).toBe(Date.parse('2027-05-22T11:05:00Z'));
  });

  it('ends at the block for an unplaced bout, and nowhere without one', () => {
    expect(fightHeaderEnd({ scheduledAt: null, durationMinutes: 5 }, BLOCK_END)).toBe(BLOCK_END);
    expect(fightHeaderEnd({ scheduledAt: null, durationMinutes: 5 }, null)).toBeNull();
  });
});

describe('partitionAtBars', () => {
  const item = (id: string, sort: number) => ({ item: id, sort });
  const bar = (id: string, sort: number) => ({ bar: id, sort });

  it('splits a weapon block around a mid-day break', () => {
    // Matches 09:00, 09:30 then Lunch 12:00 then 14:00.
    const slices = partitionAtBars(
      [item('m9', 9), item('m930', 9.5), item('m14', 14)],
      [bar('lunch', 12)],
    );
    expect(slices.map((s) => s.type)).toEqual(['segment', 'bar', 'segment']);
    const [first, , second] = slices;
    expect(first?.type === 'segment' && first.items).toEqual(['m9', 'm930']);
    expect(second?.type === 'segment' && second.items).toEqual(['m14']);
  });

  it('places an early break above the commitments (bar before item at equal time)', () => {
    const slices = partitionAtBars([item('m9', 9)], [bar('reg', 8), bar('mtg', 9)]);
    // reg(8) → mtg(9) → then the 09:00 match, so both bars lead.
    expect(slices.map((s) => s.type)).toEqual(['bar', 'bar', 'segment']);
  });

  it('is a single segment when there are no bars', () => {
    const slices = partitionAtBars([item('a', 1), item('b', 2)], []);
    expect(slices).toHaveLength(1);
    expect(slices[0]!.type).toBe('segment');
  });
});
