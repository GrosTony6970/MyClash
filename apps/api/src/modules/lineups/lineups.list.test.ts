/**
 * Who may read a Match's line-ups: the readers of its protests (`protests.controller.reads.test.ts`),
 * and what the list says. The visibility check and the service run for real over seeded tables.
 */
import 'reflect-metadata';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, mockSupabase, selectsFor } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { LineupsController } from './lineups.controller';
import { BEN, LINEUP_SELECT, MARC, PARIS, REMOVED, WIRE, setup, stored } from './lineups.fixtures';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the list', () => {
  it('holds every row of the bout, voided ones too, each with its name', async () => {
    const t = setup({
      rows: [
        stored({ id: 'l-4', turn: 3, position: 3, team_slot_id: null }),
        stored({ id: 'l-3', turn: 2, position: 2, team_slot_id: REMOVED }),
        stored({ id: 'l-1', voided: true, voided_reason: 'reset' }),
        stored({
          id: 'l-2',
          team_id: PARIS,
          team_slot_id: MARC,
          occurred_at: '2026-12-01T09:59:57Z',
        }),
        stored({ id: 'elsewhere', match_id: 'm2', team_slot_id: BEN }),
      ],
    });

    await expect(t.service.listMatchLineups('m1')).resolves.toEqual([
      { ...WIRE, id: 'l-1', voided: true },
      {
        ...WIRE,
        id: 'l-2',
        teamId: PARIS,
        teamSlotId: MARC,
        name: 'Marc M',
        occurredAt: '2026-12-01T09:59:57.000Z',
      },
      { ...WIRE, id: 'l-3', turn: 2, position: 2, teamSlotId: REMOVED, name: null, removed: true },
      { ...WIRE, id: 'l-4', turn: 3, position: 3, teamSlotId: null, name: null },
    ]);
    expect(selectsFor(t.db.from, 'match_lineups')).toEqual([LINEUP_SELECT]);
    expect(filtersFor(t.db.from, 'match_lineups', 'eq')).toEqual([['match_id', 'm1']]);
    expect(filtersFor(t.db.from, 'match_lineups', 'order')).toEqual([
      ['turn', { ascending: true }],
      ['occurred_at', { ascending: true }],
    ]);
  });

  it('names no account, and no tablet', async () => {
    const t = setup({ rows: [stored({ by_user_id: 'u-1' })] });

    const list = await t.service.listMatchLineups('m1');

    expect(JSON.stringify(list)).not.toMatch(/u-1|staff-1/);
  });

  it('a read that fails is a fault, never an empty list', async () => {
    quietFailedCalls();
    const t = setup({ rows: [stored()] });
    failCall(t.db.from, { table: 'match_lineups', verb: 'select' });

    await expect(t.service.listMatchLineups('m1')).rejects.toEqual(
      new OwnWordsError(lostOf('the read of match_lineups')),
    );
  });
});

describe('GET matches/:id/lineups', () => {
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
    const list = vi.fn(async (id: string) => [{ ...WIRE, id }]);
    const controller = new LineupsController(
      { listMatchLineups: list } as never,
      { service: db.service } as never,
      {} as never,
      new OrganizationsService({ service: db.service } as never),
    );
    return { list, controller };
  }

  it('lists a public bout to anyone, signed out included', async () => {
    const { controller } = door();
    await expect(controller.listMatchLineups('open', req())).resolves.toEqual([
      { ...WIRE, id: 'open' },
    ]);
  });

  it.each(['in a draft Event', 'in a draft Tournament'])(
    'answers [] for a bout %s, and reads no line-up',
    async (id) => {
      const { controller, list } = door();
      await expect(controller.listMatchLineups(id, req())).resolves.toEqual([]);
      expect(list).not.toHaveBeenCalled();
    },
  );

  it('lists a hidden bout to a member of its club', async () => {
    const { controller } = door();
    await expect(controller.listMatchLineups('in a draft Event', req(MEMBER))).resolves.toEqual([
      { ...WIRE, id: 'in a draft Event' },
    ]);
  });
});

describe('POST matches/:id/lineups', () => {
  const request = { request: 'of the pad' } as never;
  const body = { body: 'of the pad' } as never;
  const door = (authorize: () => Promise<unknown>) => {
    const create = vi.fn(async (..._args: unknown[]) => WIRE);
    const authorizeMatchScoring = vi.fn((..._args: unknown[]) => authorize());
    const controller = new LineupsController(
      { createLineup: create } as never,
      {} as never,
      { authorizeMatchScoring } as never,
      {} as never,
    );
    return { create, authorizeMatchScoring, controller };
  };

  it('asks who may score the bout, and leaves an Event that is over to the handler', async () => {
    const actor = { staffAccountId: 'staff-1', canOverrideLocked: false };
    const t = door(async () => actor);

    await expect(t.controller.createLineup('m1', body, request)).resolves.toEqual(WIRE);

    expect(t.authorizeMatchScoring.mock.calls).toEqual([[request, 'm1', 'leave-to-handler']]);
    expect(t.create.mock.calls).toEqual([['m1', body, actor]]);
  });

  it('lets its refusal out as it is, and writes nothing', async () => {
    const refusal = new Error('no');
    const t = door(() => Promise.reject(refusal));

    await expect(t.controller.createLineup('m1', body, request)).rejects.toBe(refusal);
    expect(t.create).not.toHaveBeenCalled();
  });
});
