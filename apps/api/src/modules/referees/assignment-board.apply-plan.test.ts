/**
 * Auto-assign writes the plan it showed, or nothing (rulings 1065 and 1072): the preview says whom each
 * proposal replaces, its key names it, and Apply refuses another one before it writes. What the
 * database does with the call is the cascade probe's (`referee-auto-assign-probe.mjs`).
 *
 * Pool A runs 10:00 to 10:20, the Swiss round is at 14:00 (`assignment-board.crew-writes.fixtures.ts`).
 */
import { describe, expect, it, vi } from 'vitest';
import { lastFunctionParams } from '../../common/testing/migration-function';
import {
  candidate,
  OTHERS,
  POOL_A,
  refusal,
  ROWS,
  staffing,
  SWISS,
  world,
} from './assignment-board.crew-writes.fixtures';

const duty = (id: string, person: string, on: { pool?: string; match?: string }, auto = true) => ({
  id,
  person_id: person,
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role: 'table',
  status: 'assigned',
  auto_assigned: auto,
  conflicts_jsonb: [],
});
type World = NonNullable<Parameters<typeof world>[0]>;
const rated = (person: string, rating: number) => ({
  ...candidate(person),
  qualifications: [{ role: 'table', rating }],
});
const run = (rows: World = {}) =>
  world({
    // Amy is preferred to Bob.
    candidates: [rated('amy', 5), rated('bob', 1)] as never,
    ruleSettings: {
      ...ROWS.ruleSettings,
      ratingBasedOrdering: true,
      workloadBalance: true,
    } as never,
    pools: [POOL_A()],
    ...rows,
  });
const byBob = [duty('d-bob', 'bob', { pool: 'pool-a' })];

describe('the write of a plan', () => {
  it('sends the old rows, the new ones, every bout that must wait, and every duty it was made on', async () => {
    const { service, db, sent } = run({
      pools: [POOL_A(['scheduled', 'voided']), SWISS(['completed']), OTHERS[0]!],
      assignments: [
        ...byBob,
        duty('d-cleo', 'cleo', { match: 's-2' }),
        duty('d-hand', 'dan', { pool: 'pool-b' }, false),
      ],
    });
    await expect(service.applyPreview('event-1')).resolves.toMatchObject({ persisted: 1 });
    expect(sent()).toEqual([
      {
        p_event_id: 'event-1',
        p_seen_row_ids: ['d-bob', 'd-cleo', 'd-hand'],
        // The started round is not staffed: its bouts and its duty are left alone.
        p_waiting_match_ids: ['m-1', 'm-3', 'm-4', 'm-9'],
        p_replaced_row_ids: ['d-bob'],
        p_rows: [{ person_id: 'amy', role: 'table', pool_id: 'pool-a', match_id: null }],
      },
    ]);
    expect(db.rpc.mock.calls[0]![0]).toBe('replace_auto_referees');
    expect(Object.keys(sent()[0]!).sort()).toEqual(
      [...lastFunctionParams('replace_auto_referees')].sort(),
    );
    expect(db.writes).toEqual([]);
  });

  it('writes nothing when nobody comes and nobody goes', async () => {
    const assignments = [duty('d-amy', 'amy', { pool: 'pool-a' })];
    const { service, sent } = run({ assignments });
    await expect(service.applyPreview('event-1')).resolves.toMatchObject({ persisted: 1 });
    expect(sent()).toEqual([]);
    await expect(service.checkAutoAssign('event-1')).resolves.toMatchObject({ changes: false });
  });

  it('says of a place that somebody holds some of its bouts, and of a Pool with an unchecked team', async () => {
    // Bob has bout 1 by hand, and nobody has the role for the others.
    const { service } = run({
      pools: [{ ...POOL_A(), uncheckedFighters: true }, OTHERS[0]!],
      candidates: [],
      assignments: [duty('d-hand', 'bob', { match: 'm-1' }, false)],
    });
    const { plan } = await service.checkAutoAssign('event-1');
    expect(
      plan.units.map(({ uncheckedFighters, places }) => [
        uncheckedFighters,
        places.map(({ empty, isPartly }) => [empty, isPartly]),
      ]),
    ).toEqual([
      [true, [[['no_qualified_users'], true]]],
      [false, [[['no_qualified_users'], false]]],
    ]);
  });

  it('takes off an automatic referee nobody can replace', async () => {
    // Pool B is at the same time, and Bob, its referee by hand, was on both.
    const assignments = [...byBob, duty('d-hand', 'bob', { pool: 'pool-b' }, false)];
    const { service, sent } = run({
      pools: [POOL_A(), OTHERS[0]!],
      candidates: [rated('bob', 1)] as never,
      assignments,
    });
    await service.applyPreview('event-1');
    expect(sent()).toEqual([
      expect.objectContaining({ p_replaced_row_ids: ['d-bob'], p_rows: [] }),
    ]);
  });

  it.each([
    ['locked', 'referee_board_locked'],
    ['stale', 'referee_plan_changed'],
    ['changed', 'referee_plan_changed'],
  ])('the database says "%s": 409 %s', async (word, code) => {
    const { service } = run({ answer: () => ({ data: word, error: null }) });
    await expect(refusal(service.applyPreview('event-1'))).resolves.toMatchObject({ code });
  });

  it('a word nobody knows, and a call that failed, are never read as done', async () => {
    const unknown = run({ answer: () => ({ data: 'maybe', error: null }) });
    await expect(unknown.service.applyPreview('event-1')).rejects.toThrow('unknown word: "maybe"');
    const failed = run({ answer: () => ({ data: null, error: { message: 'down' } as never }) });
    await expect(failed.service.applyPreview('event-1')).rejects.toThrow(
      'the call of replace_auto_referees',
    );
  });

  it('a locked board is refused before the engine runs', async () => {
    const { service, sent } = run({ locked: true });
    await expect(refusal(service.applyPreview('event-1'))).resolves.toMatchObject({
      code: 'referee_board_locked',
    });
    expect(sent()).toEqual([]);
  });
});

describe('Apply writes the plan that was shown, or nothing', () => {
  const shown = async (rows: World = {}) =>
    (await run(rows).service.checkAutoAssign('event-1')).planKey;

  it('the same Event: the same key, and it is written', async () => {
    const { service, sent } = run({ assignments: byBob });
    const planKey = (await service.previewBoard('event-1')).plan!.key;
    expect(planKey).toBe(await shown({ assignments: byBob }));
    await service.applyPreview('event-1', { planKey });
    expect(sent()).toHaveLength(1);
  });

  const later = POOL_A();
  it.each<[string, World]>([
    [
      'another referee takes the place',
      { candidates: [rated('amy', 5), rated('zed', 9)] as never },
    ],
    ['somebody else goes', { assignments: [duty('d-dan', 'dan', { pool: 'pool-a' })] }],
    ['nobody goes', { assignments: [] }],
    [
      'the Pool starts at another time',
      { pools: [{ ...later, scheduledStart: '2026-05-21T11:00:00.000Z' }] },
    ],
    ['the Pool has started', { pools: [POOL_A(['running'])] }],
    ['a place more', { slotConfigByTournament: staffing(['table'], ['table']) }],
    ['a place that stays empty', { candidates: [] }],
  ])('when %s since: 409, and nothing is sent', async (_what, now) => {
    const planKey = await shown({ assignments: byBob });
    const { service, sent } = run({ assignments: byBob, ...now });
    await expect(refusal(service.applyPreview('event-1', { planKey }))).resolves.toMatchObject({
      code: 'referee_plan_changed',
    });
    expect(sent()).toEqual([]);
  });

  it('an empty place whose reason is another one is another plan', async () => {
    const nobody = (over: World) => shown({ candidates: [rated('lea', 1)] as never, ...over });
    const slots = staffing(['table'], ['table']);
    const inHerPool = await nobody({ slotConfigByTournament: slots });
    const withNobody = await shown({ candidates: [], slotConfigByTournament: slots });
    expect(inHerPool).not.toBe(withNobody);
  });

  it('a name corrected since, and what the run leaves alone, change nothing', async () => {
    const pools = [POOL_A(), SWISS(['completed'])];
    const planKey = await shown({ pools, assignments: byBob });
    const renamed = [{ ...rated('amy', 5), displayName: 'Amélie' }, rated('bob', 1)] as never;
    const assignments = [...byBob, duty('d-swiss', 'dan', { match: 's-2' }, false)];
    await expect(shown({ pools, candidates: renamed, assignments })).resolves.toBe(planKey);
  });
});

describe('the plan in words', () => {
  it('names who comes and who goes on each place, and counts what is left alone', async () => {
    const { service } = run({
      pools: [POOL_A(), SWISS(['completed']), OTHERS[0]!],
      candidates: [rated('amy', 5), rated('bob', 1)] as never,
      slotConfigByTournament: staffing(['table'], ['table']),
      assignments: [
        ...byBob,
        duty('d-dan', 'dan', { pool: 'pool-a' }),
        duty('h-1', 'cleo', { match: 'm-9' }, false),
      ],
    });
    const { plan, locked } = await service.checkAutoAssign('event-1');
    expect(locked).toBe(false);
    expect(plan).toMatchObject({ keptByHand: 1, startedUnits: 1 });
    expect(plan.units.map((unit) => [unit.unitId, unit.unitName, unit.start])).toEqual([
      ['pool-a', 'Longsword · pool-a', '2026-05-21T10:00:00.000Z'],
      ['pool-b', 'Longsword · pool-b', '2026-05-21T10:00:00.000Z'],
    ]);
    const person = (id: string) => ({ personId: id, name: id, role: 'table' });
    // Bob stays: he is said nowhere. Dan is off the referee list: no name is known.
    expect(
      plan.units[0]!.places.map(({ takes, leaves, empty }) => ({ takes, leaves, empty })),
    ).toEqual([
      {
        takes: [{ ...person('amy'), bouts: null }],
        leaves: [{ ...person('dan'), name: '' }],
        empty: null,
      },
      { takes: [], leaves: [], empty: null },
    ]);
    expect(plan.units[1]!.places.at(-1)!.empty).toEqual(['referees_overlap']);
  });

  it('says on which bouts, when somebody by hand keeps the others', async () => {
    const assignments = ['m-1', 'm-2', 'm-3'].map((m) =>
      duty(`h-${m}`, 'dan', { match: m }, false),
    );
    const { plan } = await run({ assignments }).service.checkAutoAssign('event-1');
    expect(plan.units[0]!.places[0]!.takes).toEqual([
      { personId: 'amy', name: 'amy', role: 'table', bouts: ['m-4'] },
    ]);
  });
});

describe('the preview on the cards', () => {
  const cards = async (rows: World) => {
    const { service } = run(rows);
    vi.mocked(service.getBoard).mockRestore();
    const board = await service.previewBoard('event-1');
    return { board, slots: board.pools[0]!.roleSlots };
  };

  it('shows the proposal over the automatic referee it replaces, and names who goes', async () => {
    const { board, slots } = await cards({
      assignments: byBob,
      candidates: [rated('amy', 5), rated('bob', 1)] as never,
    });
    expect(slots[0]).toMatchObject({
      assignment: { personId: 'amy', displayName: 'amy', isProposal: true, autoAssigned: true },
      holders: [{ personId: 'amy', displayName: 'amy', bouts: 4, isProposal: true }],
      leaving: [{ displayName: 'bob' }],
    });
    expect(board.plan).toMatchObject({ changes: true });
  });

  it('shows one who stays as he is, with the id of his duty: he can be taken off', async () => {
    const { board, slots } = await cards({
      assignments: byBob,
      candidates: [rated('bob', 1)] as never,
    });
    expect(slots[0]!.assignment).toMatchObject({ id: 'd-bob', personId: 'bob', isProposal: false });
    expect(slots[0]!.leaving).toBeUndefined();
    expect(board.plan).toMatchObject({ changes: false });
  });

  it('shows who keeps some bouts and who comes on the empty ones, side by side', async () => {
    const assignments = ['m-1', 'm-2', 'm-3'].map((m) =>
      duty(`h-${m}`, 'dan', { match: m }, false),
    );
    const { slots } = await cards({ assignments });
    expect(slots[0]!.holders).toEqual([
      { personId: 'dan', displayName: '', bouts: 3 },
      { personId: 'amy', displayName: 'amy', bouts: 1, isProposal: true },
    ]);
    expect(slots[0]!.assignment).toMatchObject({ personId: 'dan', isProposal: false });
  });

  it('the one by hand on the whole Pool stays on every bout when another comes on some', async () => {
    // Paul holds the first place; the second accepts his role too, and Marc keeps two bouts of it.
    const marc = ['m-1', 'm-2'].map((m) => ({
      ...duty(`h-${m}`, 'marc', { match: m }, false),
      role: 'assessor',
    }));
    const { slots } = await cards({
      slotConfigByTournament: staffing(['table'], ['table', 'assessor']),
      assignments: [duty('h-paul', 'paul', { pool: 'pool-a' }, false), ...marc],
    });
    const shown = slots.map((slot) => slot.holders.map((h) => [h.personId, h.bouts, h.isProposal]));
    expect(shown).toEqual([
      [['paul', 4, undefined]],
      [
        ['amy', 2, true],
        ['marc', 2, undefined],
      ],
    ]);
  });

  it('says who goes from a place that stays empty, and why nobody was found', async () => {
    const { slots } = await cards({ assignments: byBob, candidates: [] });
    expect(slots[0]).toMatchObject({
      assignment: null,
      leaving: [{ displayName: '' }],
      missingReasons: ['no_qualified_users'],
    });
  });

  it('the board that is no preview carries no plan', async () => {
    const { service } = run();
    vi.mocked(service.getBoard).mockRestore();
    expect((await service.getBoard('event-1')).plan).toBeUndefined();
  });
});
