/**
 * What the board says of a crew after it was written on part of a round (rulings 1064 and 1068): a
 * duty is judged on the bouts its rows hold, as it was when it was written. Each case writes with
 * "Assign", stores what was sent, and reads the board's conflicts, the lock's and the banner's list.
 *
 * The Swiss round is at 14:00: Ben v Cléo, then Dan v Eve five minutes later.
 */
import { describe, expect, it } from 'vitest';
import {
  bout,
  candidate,
  POOL_A,
  refusal,
  ROWS,
  staffing,
  SWISS,
  unit,
  world,
} from './assignment-board.crew-writes.fixtures';

type Row = Record<string, unknown>;
const row = (personId: string, on: { match?: string; pool?: string }, stored: unknown[] = []) => ({
  id: `d-${personId}-${on.match ?? on.pool}`,
  person_id: personId,
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role: 'table',
  status: 'assigned',
  auto_assigned: false,
  conflicts_jsonb: stored,
});

/** The round, its first bout over; Pool C is one bout on another piste, at `poolCAt`. */
const round = (poolCAt = '18:00') => [
  SWISS(['completed']),
  { ...unit('pool-c', 'pool', [bout('c-1', poolCAt, 'reg-lea', 'reg-eve')]), liceId: 'lice-2' },
];
const candidates = ['ben', 'ref', 'zoe'].map(candidate);

/** Assign on the round, then the conflicts of the board that holds what was written. */
async function assignedThenJudged(personId: string, assignments: Row[], poolCAt?: string) {
  const before = world({ pools: round(poolCAt), candidates, assignments });
  await before.assign({ poolId: 'swiss-r1-l1', personId, confirm: true });
  const [sent] = before.sent();
  const written = (sent!['p_match_ids'] as string[]).map((match) =>
    row(personId, { match }, sent!['p_conflicts'] as unknown[]),
  );
  const after = world({
    pools: round(poolCAt),
    candidates,
    assignments: [...assignments, ...written],
  });
  const { conflicts } = await after.service.getCrewConflicts('event-1');
  return { written: written.map((r) => r.match_id), conflicts };
}

describe('the places that are empty when the referees are locked', () => {
  const emptyOf = async (over: Parameters<typeof world>[0]) =>
    (await world({ candidates, ...over }).service.checkEvent('event-1')).emptyPlaces;
  const slotConfigByTournament = staffing(['director'], ['table']);

  it('are those with nobody, and those with nobody on some bouts that wait', async () => {
    // Pool A: nobody directs, and Zoé has one bout of the table. Pool C: Ben has the table.
    const pools = [POOL_A(), round()[1]!];
    const assignments = [row('zoe', { match: 'm-1' }), row('ben', { pool: 'pool-c' })];
    expect(await emptyOf({ pools, slotConfigByTournament, assignments })).toBe(3);
    // A bout under way: the others still need somebody.
    const started = [POOL_A(['running']), round()[1]!];
    expect(await emptyOf({ pools: started, slotConfigByTournament, assignments })).toBe(3);
  });

  it('are none on what has started whole, nor on what is voided', async () => {
    const pools = [
      POOL_A(['completed', 'running', 'completed', 'completed']),
      SWISS(['voided', 'voided']),
    ];
    expect(await emptyOf({ pools, slotConfigByTournament })).toBe(0);
  });
});

describe('a crew on part of a Swiss round is judged on its own bouts', () => {
  it('one who fought the first bout takes the rest: nothing Impossible, what was confirmed stays so', async () => {
    const { written, conflicts } = await assignedThenJudged('ben', []);
    expect(written).toEqual(['s-2']);
    expect(conflicts).toEqual([
      expect.objectContaining({
        personId: 'ben',
        unitId: 'swiss-r1-l1',
        level: 'fine',
        start: '2026-05-21T14:05:00.000Z',
        reasons: [expect.objectContaining({ code: 'own_pool', confirmed: true })],
      }),
    ]);
  });

  it('one who refereed elsewhere during the first bout takes the rest', async () => {
    const elsewhere = [row('ref', { pool: 'pool-c' })];
    await expect(assignedThenJudged('ref', elsewhere, '14:00')).resolves.toEqual({
      written: ['s-2'],
      conflicts: [],
    });
  });

  it('the one replaced after the first bout may referee elsewhere during the rest', async () => {
    const assignments = [
      row('ref', { match: 's-1' }),
      row('zoe', { match: 's-2' }),
      row('ref', { pool: 'pool-c' }),
    ];
    const { service } = world({ pools: round('14:05'), candidates, assignments });
    await expect(service.getCrewConflicts('event-1')).resolves.toMatchObject({ conflicts: [] });
  });
});

describe('a crew on every live bout of a unit is one duty over the whole of it', () => {
  const both = (first: unknown[] = [], second: unknown[] = []) => [
    row('ref', { match: 's-1' }, first),
    row('ref', { match: 's-2' }, second),
  ];

  it('a clash in one bout only is said once, from the start of the round, a voided bout aside', async () => {
    const pools = [...round('14:05').slice(1), SWISS()];
    const three = unit('swiss-r1-l1', 'swiss', [
      ...SWISS().matches.map((m) => ({ ...m, status: 'scheduled' as string })),
      bout('s-3', '14:10', 'reg-lea', 'reg-ben', 'voided'),
    ] as never);
    for (const swiss of [pools[1]!, three]) {
      const assignments = [...both(), row('ref', { pool: 'pool-c' })];
      const { service } = world({ pools: [pools[0]!, swiss], candidates, assignments });
      const { conflicts } = await service.getCrewConflicts('event-1');
      expect(conflicts.filter((c) => c.unitId === 'swiss-r1-l1')).toEqual([
        expect.objectContaining({ level: 'impossible', start: '2026-05-21T14:00:00.000Z' }),
      ]);
    }
  });

  it('written in two times, a reason confirmed on the second one is confirmed', async () => {
    const confirmed = [{ code: 'own_pool', label: 'Longsword' }];
    const members = [{ sideId: 'reg-ref', registrationId: 'reg-ref', personId: 'ref' }];
    // The referee fights in the phase, in a bout of another round.
    const other = {
      ...unit('swiss-r2-l1', 'swiss', [bout('s-9', '17:00', 'reg-ref', 'reg-eve')]),
      members,
    } as never;
    const { service } = world({
      pools: [SWISS(), other],
      candidates,
      assignments: both([], confirmed),
      fighterRegistrationIdsByPerson: new Map([
        ...ROWS.fighterRegistrationIdsByPerson,
        ['ref', ['reg-ref']],
      ]),
    });
    const { conflicts } = await service.getCrewConflicts('event-1');
    expect(conflicts.map((c) => [c.level, c.reasons.map((r) => r.confirmed)])).toEqual([
      ['fine', [true]],
    ]);
  });
});

it('a real Pool held bout by bout is judged bout by bout, as before', async () => {
  // Léa fights m-1 and m-3; she referees m-2 and m-4.
  const assignments = [row('lea', { match: 'm-2' }), row('lea', { match: 'm-4' })];
  const { service } = world({ pools: [POOL_A()], assignments });
  const { conflicts } = await service.getCrewConflicts('event-1');
  expect(conflicts.map((c) => c.reasons.map((r) => r.code))).toEqual([['own_pool']]);
});

/**
 * Bout 1 of the round is voided and Zoé is still written on it. No place shows her, so nobody can take
 * her off: it must not book her, nor show as a duty of hers.
 */
describe('a duty left on a voided bout', () => {
  const bracket = (status: string) =>
    unit('match-qf', 'bracket', [bout('qf', '14:00', 'reg-dan', 'reg-eve', status)]);
  it.each([
    ['a Swiss round', 's-1', SWISS(['voided']), SWISS()],
    ['a bracket bout', 'qf', bracket('voided'), bracket('scheduled')],
    ['a real Pool', 'm-1', POOL_A(['voided']), POOL_A()],
  ])('on %s books nobody and is no conflict', async (_what, match, voided, live) => {
    const at = live.matches[0]!.scheduledAt!.slice(11, 16);
    const elsewhere = {
      ...unit('pool-c', 'pool', [bout('c-1', at, 'reg-lea', 'reg-eve')]),
      liceId: 'lice-2',
    };
    const assignments = [row('zoe', { match }), row('zoe', { pool: 'pool-c' })];
    const conflicts = async (first: typeof live) => {
      const { service } = world({ pools: [first, elsewhere], candidates, assignments });
      return (await service.getCrewConflicts('event-1')).conflicts.map((c) => c.unitId);
    };
    await expect(conflicts(live)).resolves.toEqual([live.id, 'pool-c']);
    await expect(conflicts(voided)).resolves.toEqual([]);
  });
});

it('one still on a bout of the round is refused elsewhere at that time', async () => {
  const assignments = [row('zoe', { match: 's-2' })];
  const { assign } = world({ pools: round('14:05'), candidates, assignments });
  await expect(refusal(assign({ poolId: 'pool-c', personId: 'zoe' }))).resolves.toMatchObject({
    code: 'referee_impossible',
  });
});
