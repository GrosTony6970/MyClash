/**
 * What setting several places of one Pool would do (slice S8, ruling 1063.5), over the real board and the
 * real checker: `checkPoolCrew` writes nothing, and `setPoolRole` then writes what it said.
 *
 * Pool A, every five minutes from 10:00: Léa v Ben, Ben v Cléo, Léa v Cléo, Ben v Dan
 * (`assignment-board.crew-writes.fixtures.ts`). Paul directs it, and Marc has the table.
 */
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { AssignmentBoardPool } from './assignment-board.service';
import {
  OTHERS,
  POOL_A,
  refusal,
  skilled,
  staffing,
  SWISS,
  unit,
  world,
} from './assignment-board.crew-writes.fixtures';
import type { PlaceAsked } from './pool-crew-check';

const row = (personId: string, role: string, on: { match?: string; pool?: string }, over = {}) => ({
  id: `${personId}-${role}-${on.match ?? on.pool}`,
  person_id: personId,
  pool_id: on.pool ?? null,
  match_id: on.match ?? null,
  role,
  status: 'assigned',
  auto_assigned: false,
  conflicts_jsonb: [],
  ...over,
});
const PAUL_DIRECTS = row('paul', 'director', { pool: 'pool-a' });
const MARC_TABLE = row('marc', 'table', { pool: 'pool-a' });
type World = NonNullable<Parameters<typeof world>[0]>;
const board = (over: World = {}) =>
  world({
    slotConfigByTournament: staffing(['director'], ['table']),
    candidates: ['paul', 'marc', 'anna', 'lea'].map((name) => skilled(name, ['director', 'table'])),
    assignments: [PAUL_DIRECTS, MARC_TABLE],
    ...over,
  });
const take = (role: string, personId: string | null): PlaceAsked => ({ role, personId });
const check = (places: PlaceAsked[], over: World = {}, poolId = 'pool-a') =>
  board(over).service.checkPoolCrew('event-1', poolId, places);
const codes = (reasons: readonly { code: string }[] | undefined) =>
  reasons?.map(({ code }) => code);

describe('what setting the places of a Pool would do', () => {
  it('says who comes and who goes from how many bouts, and writes nothing', async () => {
    const { service, db } = board();
    const { places, ...pool } = await service.checkPoolCrew('event-1', 'pool-a', [
      take('director', 'anna'),
      take('table', null),
    ]);
    expect(pool).toEqual({
      locked: false,
      started: false,
      sharesARole: false,
      onePlace: [],
      uncheckedFighters: false,
      bouts: 4,
    });
    expect(places).toEqual([
      {
        role: 'director',
        personId: 'anna',
        verdict: expect.objectContaining({ level: 'fine' }),
        leaving: [{ personId: 'paul', bouts: 4 }],
        own: [],
        nobodyOn: [],
        unchanged: false,
      },
      {
        role: 'table',
        personId: null,
        verdict: null,
        leaving: [{ personId: 'marc', bouts: 4 }],
        own: [],
        nobodyOn: ['m-1', 'm-2', 'm-3', 'm-4'],
        unchanged: false,
      },
    ]);
    expect(db.rpc).not.toHaveBeenCalled();
  });

  it('leaves out the bouts she fights: who holds the place there keeps it, or nobody has it', async () => {
    const asked = [take('director', 'lea')];
    const [held] = (await check(asked)).places;
    expect(held).toMatchObject({
      leaving: [{ personId: 'paul', bouts: 2 }],
      own: [
        { matchId: 'm-1', keeps: ['paul'] },
        { matchId: 'm-3', keeps: ['paul'] },
      ],
      nobodyOn: [],
    });
    expect(held!.verdict!.level).toBe('discouraged');
    expect(codes(held!.verdict!.reasons)).toContain('own_pool');

    const [empty] = (await check(asked, { assignments: [] })).places;
    expect(empty).toMatchObject({
      leaving: [],
      own: [
        { matchId: 'm-1', keeps: [] },
        { matchId: 'm-3', keeps: [] },
      ],
      nobodyOn: ['m-1', 'm-3'],
    });
  });

  it('judges a place with the ones before it in it', async () => {
    // Marc has the table: alone, directing too is a second role. Once Anna has taken it, it is not.
    const [alone] = (await check([take('director', 'marc')])).places;
    expect(codes(alone!.verdict!.reasons)).toEqual(['two_roles']);
    const [, after] = (await check([take('table', 'anna'), take('director', 'marc')])).places;
    expect(after!.verdict!.level).toBe('fine');
    // And the other way: the first place gives him a duty the second one meets.
    const twice = [take('director', 'anna'), take('table', 'anna')];
    const [first, second] = (await check(twice)).places;
    expect(first!.verdict!.level).toBe('fine');
    expect(codes(second!.verdict!.reasons)).toEqual(['two_roles']);
  });

  it('names a place that is so already', async () => {
    const { places } = await check([take('director', 'paul'), take('table', 'anna')]);
    expect(places.map((place) => place.unchanged)).toEqual([true, false]);
    // On half of its bouts only, she comes onto the others.
    const half = ['m-1', 'm-2'].map((match) => row('paul', 'director', { match }));
    const [rest] = (await check([take('director', 'paul')], { assignments: half })).places;
    expect(rest).toMatchObject({ unchanged: false, leaving: [], nobodyOn: [] });
    // Nobody there, and nobody asked.
    const [none] = (await check([take('director', null)], { assignments: [] })).places;
    expect(none!.unchanged).toBe(true);
  });

  it('answers an Impossible place with its reasons: he fights at that time', async () => {
    const pools = [POOL_A(), SWISS(), ...OTHERS];
    const [eve] = (
      await check([take('director', 'eve')], { pools, candidates: [skilled('eve', ['director'])] })
    ).places;
    expect(eve!.verdict!.level).toBe('impossible');
    expect(codes(eve!.verdict!.reasons)).toContain('fights_overlap');
  });

  it('of a Pool with no bout yet: its crew is on the whole of it', async () => {
    const pools = [unit('pool-a', 'pool', [])];
    const { bouts, places } = await check([take('director', 'anna'), take('table', 'marc')], {
      pools,
    });
    expect(bouts).toBe(0);
    expect(places).toMatchObject([
      { leaving: [{ personId: 'paul', bouts: 0 }], nobodyOn: [], unchanged: false },
      { leaving: [], unchanged: true },
    ]);
  });

  it.each<[string, World, object]>([
    ['locked', { locked: true }, { locked: true }],
    ['started', { pools: [POOL_A(['running'])] }, { started: true }],
    ['not started by a voided bout', { pools: [POOL_A(['voided'])] }, { started: false, bouts: 3 }],
    [
      'with two places of one role',
      { slotConfigByTournament: staffing(['director'], ['table'], ['table']) },
      { sharesARole: true },
    ],
    [
      'with a team that cannot be checked',
      { pools: [{ ...POOL_A(), uncheckedFighters: true } as AssignmentBoardPool] },
      { uncheckedFighters: true },
    ],
  ])('says that the Pool is %s', async (_what, over, said) => {
    expect(await check([take('director', 'anna')], over)).toMatchObject(said);
  });

  it('says which of the roles asked are one place: the second would take the first off', async () => {
    const slotConfigByTournament = staffing(['director', 'assessor'], ['table']);
    const candidates = ['marc', 'anna'].map((name) => skilled(name, ['director', 'assessor']));
    const over = { slotConfigByTournament, candidates };
    const both = await check([take('assessor', 'anna'), take('director', 'marc')], over);
    expect(both.onePlace).toEqual([['assessor', 'director']]);
    // Paul has it, asked again as he is: it is still one place.
    const cleared = await check([take('director', null), take('assessor', 'anna')], over);
    expect(cleared.onePlace).toEqual([['director', 'assessor']]);
    const apart = await check([take('director', 'marc'), take('table', null)], over);
    expect(apart.onePlace).toEqual([]);
  });

  it('refuses somebody given a role that no place of the Pool takes: a place taken out in Staffing', async () => {
    const slotConfigByTournament = staffing(['table']);
    const asked = check([take('table', 'anna'), take('director', 'marc')], {
      slotConfigByTournament,
    });
    expect(await refusal(asked)).toMatchObject({ code: 'referee_no_place' });
  });

  it('lets a clear of such a role pass, as setPoolRole does (K5)', async () => {
    const slotConfigByTournament = staffing(['table']);
    const asked = await check([take('table', 'anna'), take('director', null)], {
      slotConfigByTournament,
    });
    expect(asked.places.map(({ role, personId }) => [role, personId])).toEqual([
      ['table', 'anna'],
      ['director', null],
    ]);
  });

  it('refuses a Pool that is not on the board, and somebody without the role', async () => {
    await expect(check([take('director', 'anna')], {}, 'swiss-r1-l1')).rejects.toThrow(
      NotFoundException,
    );
    const candidates = [skilled('anna', ['table'])];
    await expect(check([take('director', 'anna')], { candidates })).rejects.toThrow(
      BadRequestException,
    );
  });
});

describe('the write of a place, as it was asked', () => {
  const put = (over: World = {}) => {
    const made = board(over);
    const write = { poolId: 'pool-a', role: 'director', personId: 'anna', confirm: false };
    return { ...made, done: made.service.setPoolRole('event-1', { ...write, wholePlace: true }) };
  };

  it('of one role: every holder goes, and a duty that came since refuses it', async () => {
    const { sent, done } = put();
    await done;
    expect(sent()).toMatchObject([
      {
        p_role: 'director',
        p_other_roles: [],
        p_replaced_person_ids: null,
        p_seen_row_ids: [PAUL_DIRECTS.id, MARC_TABLE.id],
      },
    ]);
    const moved = put({ answer: () => ({ data: 'changed', error: null }) });
    expect(await refusal(moved.done)).toMatchObject({ code: 'referee_pool_changed' });
  });

  it('of a place that accepts two roles: whoever holds it in the other one goes too', async () => {
    const over = {
      slotConfigByTournament: staffing(['director', 'assessor'], ['table']),
      assignments: [row('paul', 'assessor', { pool: 'pool-a' }), MARC_TABLE],
    };
    const [place] = (await check([take('director', 'anna')], over)).places;
    expect(place).toMatchObject({ leaving: [{ personId: 'paul', bouts: 4 }], unchanged: false });
    const { sent, done } = put(over);
    await done;
    expect(sent()).toMatchObject([
      { p_role: 'director', p_other_roles: ['assessor'], p_replaced_person_ids: ['paul'] },
    ]);
  });
});
