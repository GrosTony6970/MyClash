/**
 * The one read of a pair (`orders-read.ts`) and the doors around it: who may read a Match's pair (the
 * readers of its line-ups, `lineups.list.test.ts`), and who may declare one.
 */
import 'reflect-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { warningsOf } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { columnsFromSelect } from '../../common/testing/supabase-select-parse';
import { OrganizationsService } from '../organizations/organizations.service';
import { OrdersController } from './orders.controller';
import { declaredOrdersOf } from './orders-read';
import { LYON, PAIR, REMOVED, WIRE, pairRows, setup, stored } from './orders.fixtures';

/** The read of a pair, written out: the constant must not drift from what is asserted here. */
const ORDERS_READ =
  'id, match_id, team_id, place, position, team_slot_id, client_uuid, recorded_at, team_slots(person_id, persons(given_name, family_name))';

let warned: () => string[];

beforeEach(() => {
  warned = warningsOf('DeclaredOrders');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the read of a pair', () => {
  it('is the bout’s live pair, each team by place, with names, read whole by its select', async () => {
    // Stored out of order: the answer orders the places, and the teams by id.
    const rows = pairRows().reverse();
    rows.push(stored({ id: 'voided', team_slot_id: REMOVED, voided: true }));
    rows.push(...pairRows(PAIR, 'm2', 'elsewhere'));
    const t = setup({ rows });

    await expect(t.service.readOrders('m1')).resolves.toEqual({ orders: WIRE });

    expect(selectsFor(t.db.from, 'match_orders')).toEqual([ORDERS_READ, ORDERS_READ]);
    expect(filtersFor(t.db.from, 'match_orders', 'in')).toEqual([
      ['match_id', ['m1']],
      ['match_id', ['m1']],
    ]);
    expect(filtersFor(t.db.from, 'match_orders', 'eq')).toEqual([
      ['voided', false],
      ['voided', false],
    ]);
    expect(filtersFor(t.db.from, 'match_orders', 'order')).toEqual([['id'], ['id']]);
    expect(filtersFor(t.db.from, 'match_orders', 'gt')).toEqual([['id', 'order-6']]);
    expect(filtersFor(t.db.from, 'match_orders', 'limit')).toEqual([[1000], [1000]]);
  });

  it('of a member whose name was removed says so, and keeps the number', async () => {
    const rows = pairRows();
    rows[0] = { ...stored({ id: 'order-1', position: 2, team_slot_id: REMOVED }) };
    const t = setup({ rows });

    const { orders } = await t.service.readOrders('m1');

    expect(orders?.teams[0]?.places[0]).toEqual({
      position: 2,
      teamSlotId: REMOVED,
      name: null,
      removed: true,
    });
  });

  it('is null for a bout with no pair', async () => {
    const t = setup({ rows: pairRows(PAIR, 'm2') });

    await expect(t.service.readOrders('m1')).resolves.toEqual({ orders: null });
  });

  it('of one team only is a fault, logged by ids, and no pair is answered', async () => {
    const t = setup({ rows: pairRows().filter((row) => row['team_id'] === LYON) });

    await expect(t.service.readOrders('m1')).resolves.toEqual({ orders: null });

    expect(warned()).toEqual(['bout m1 holds live orders of 1 team(s): no pair is sent']);
  });

  it('names no account, and no tablet', async () => {
    const t = setup({ rows: pairRows() });

    const answer = await t.service.readOrders('m1');

    expect(JSON.stringify(answer)).not.toMatch(/staff|by_user|u-1/);
  });

  it('a read that fails is a fault, never "no pair"', async () => {
    const t = setup({ rows: pairRows() });
    failCall(t.db.from, { table: 'match_orders', verb: 'select' });

    await expect(t.service.readOrders('m1')).rejects.toEqual(
      new OwnWordsError(lostOf('the read of match_orders')),
    );
  });

  it('of 201 bouts is cut in two pieces of the id list, each read page after page', async () => {
    const ids = Array.from({ length: 201 }, (_, n) => `m${n + 1}`);
    const t = setup({ rows: [...pairRows(PAIR, 'm1', 'a'), ...pairRows(PAIR, 'm201', 'b')] });

    const pairs = await declaredOrdersOf(t.db.service as never, ids);

    expect([...pairs.keys()]).toEqual(['m1', 'm201']);
    expect(filtersFor(t.db.from, 'match_orders', 'in')).toEqual([
      ['match_id', ids.slice(0, 200)],
      ['match_id', ids.slice(0, 200)],
      ['match_id', ['m201']],
      ['match_id', ['m201']],
    ]);
    expect(filtersFor(t.db.from, 'match_orders', 'gt')).toEqual([
      ['id', 'a-6'],
      ['id', 'b-6'],
    ]);
  });

  it('of no bout reads nothing', async () => {
    const t = setup();

    await expect(declaredOrdersOf(t.db.service as never, [])).resolves.toEqual(new Map());
    expect(queriedTables(t.db.from)).toEqual([]);
  });

  // A fixture with a column the select lost would answer it anyway: the double ignores projections.
  it('is tested on rows of exactly the select’s columns, and the column it filters on', () => {
    const columns = [...columnsFromSelect(ORDERS_READ, {}), 'team_slots', 'voided'];
    expect(Object.keys(stored()).sort()).toEqual(columns.sort());
  });
});

describe('GET matches/:id/orders', () => {
  const MEMBER = 'a0000000-0000-4000-8000-000000000001';
  const req = (user?: string) =>
    ({
      headers: {},
      cookies: {},
      identity: user ? { kind: 'claimed', userId: user, email: null } : { kind: 'anonymous' },
      staffSession: null,
    }) as never;
  const bout = (id: string, tournament: string, event: string) => ({
    id,
    phases: {
      tournaments: {
        status: tournament,
        events: { id: 'event-1', status: event, organization_id: 'org-a', event_kind: null },
      },
    },
  });

  function door() {
    const db = mockSupabase({
      matches: {
        rows: [
          bout('open', 'running', 'published'),
          bout('in a draft Event', 'running', 'draft'),
          bout('in a draft Tournament', 'draft', 'published'),
        ],
      },
      organization_members: {
        rows: [{ organization_id: 'org-a', user_id: MEMBER, role: 'read_only' }],
      },
    });
    const read = vi.fn(async (_id: string) => ({ orders: WIRE }));
    const controller = new OrdersController(
      { readOrders: read } as never,
      { service: db.service } as never,
      {} as never,
      new OrganizationsService({ service: db.service } as never),
    );
    return { read, controller };
  }

  it('reads a public bout’s pair for anyone, signed out included', async () => {
    const { controller, read } = door();
    await expect(controller.readMatchOrders('open', req())).resolves.toEqual({ orders: WIRE });
    expect(read.mock.calls).toEqual([['open']]);
  });

  it.each(['in a draft Event', 'in a draft Tournament'])(
    'answers no pair for a bout %s, and reads none',
    async (id) => {
      const { controller, read } = door();
      await expect(controller.readMatchOrders(id, req())).resolves.toEqual({ orders: null });
      expect(read).not.toHaveBeenCalled();
    },
  );

  it('reads a hidden bout’s pair for a member of its club', async () => {
    const { controller } = door();
    await expect(controller.readMatchOrders('in a draft Event', req(MEMBER))).resolves.toEqual({
      orders: WIRE,
    });
  });
});

describe('POST matches/:id/orders', () => {
  const request = { request: 'of the pad' } as never;
  const body = { body: 'of the pad' } as never;
  const door = (authorize: () => Promise<unknown>) => {
    const create = vi.fn(async (..._args: unknown[]) => ({ orders: WIRE }));
    const authorizeMatchScoring = vi.fn((..._args: unknown[]) => authorize());
    const controller = new OrdersController(
      { createOrders: create } as never,
      {} as never,
      { authorizeMatchScoring } as never,
      {} as never,
    );
    return { create, authorizeMatchScoring, controller };
  };

  it('asks who may score the bout, and leaves an Event that is over to the handler', async () => {
    const actor = { staffAccountId: 'staff-1', canOverrideLocked: false };
    const t = door(async () => actor);

    await expect(t.controller.createMatchOrders('m1', body, request)).resolves.toEqual({
      orders: WIRE,
    });

    expect(t.authorizeMatchScoring.mock.calls).toEqual([[request, 'm1', 'leave-to-handler']]);
    expect(t.create.mock.calls).toEqual([['m1', body, actor]]);
  });

  it('lets its refusal out as it is, and writes nothing', async () => {
    const refusal = new Error('no');
    const t = door(() => Promise.reject(refusal));

    await expect(t.controller.createMatchOrders('m1', body, request)).rejects.toBe(refusal);
    expect(t.create).not.toHaveBeenCalled();
  });
});
