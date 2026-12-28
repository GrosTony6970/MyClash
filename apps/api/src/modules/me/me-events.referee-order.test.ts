import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveDutyWindows } from '../schedule/duty-windows';
import { MeEventsService } from './me-events.service';

// The helper is a plain module with reads of its own, proven by its own test.
// Mocked here so this file holds what the service hands it and what it does
// with the answer.
vi.mock('../schedule/duty-windows', () => ({ resolveDutyWindows: vi.fn() }));
const dutyWindows = vi.mocked(resolveDutyWindows);

/**
 * Referee duties on the /me event hub are a "what do I do next" list, so they
 * must come back chronologically — `referee_assignments` has no natural order,
 * and a duty's time is worked out from its Matches, which SQL cannot order by.
 * Same thenable-chain mock as me-events.list.test, plus per-table chain capture
 * so the read itself can be asserted.
 */
type Chain = Promise<unknown> & Record<string, ReturnType<typeof vi.fn>>;
function q(result: unknown): Chain {
  const promise = Promise.resolve(result) as Chain;
  for (const m of ['select', 'eq', 'in', 'neq', 'order', 'or', 'not', 'maybeSingle']) {
    promise[m] = vi.fn(() => promise);
  }
  return promise;
}

const EVENT = {
  id: 'e-1',
  slug: 'fosse-2027',
  name: 'Fosse aux Lions 2027',
  start_date: '2027-05-22',
  end_date: '2027-05-23',
  status: 'published',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
};

/** A referee_assignments row as PostgREST returns it (embeds flattened away). */
const ASSIGNMENT = (
  id: string,
  scope: { eventId?: string; poolId?: string | null; matchId?: string | null } = {},
) => ({
  id,
  role: 'referee_table',
  event_id: scope.eventId ?? 'e-1',
  pool_id: scope.poolId ?? null,
  match_id: scope.matchId ?? null,
  events: { ...EVENT, id: scope.eventId ?? 'e-1' },
  pools: null,
  matches: null,
  lices: null,
});

/** The helper's answer: a window for every duty, untimed unless listed. */
function windowsAre(times: Record<string, [string, string | null]>) {
  dutyWindows.mockImplementation(
    async (_db, _logger, duties) =>
      new Map(
        duties.map((duty) => {
          const [startsAt, endsAt] = times[duty.id] ?? [null, null];
          return [duty.id, { startsAt, endsAt }];
        }),
      ),
  );
}

/** A signed-in caller with no staff session. */
const READER = { userId: 'user-1', staff: null };

// The visibility read (ruling 164): both published, so nobody is asked for membership.
const VISIBLE_EVENTS = ['e-1', 'e-2'].map((id) => ({ ...EVENT, id, organization_id: 'org-1' }));

function buildService(assignments: unknown, matches: unknown[] = [], slots: unknown[] = []) {
  const chains = new Map<string, Chain>();
  const supabase = {
    service: {
      from: vi.fn((table: string) => {
        const chain =
          table === 'referee_assignments'
            ? q(assignments)
            : table === 'global_persons'
              ? q({ data: { id: 'gp-1' }, error: null })
              : table === 'matches'
                ? q({ data: matches, error: null })
                : table === 'events'
                  ? q({ data: VISIBLE_EVENTS, error: null })
                  : q({ data: table === 'bracket_slots' ? slots : [], error: null });
        if (!chains.has(table)) chains.set(table, chain);
        return chain;
      }),
    },
  };
  return { service: new MeEventsService(supabase as never, {} as never, {} as never), chains };
}

const rows = (data: unknown[]) => ({ data, error: null });

afterEach(() => {
  vi.restoreAllMocks();
  dutyWindows.mockReset();
});

describe('MeEventsService.listMyEvents — referee duty times and order', () => {
  it('reads the duty scope and no stored time, and leaves the order to the service', async () => {
    windowsAre({});
    const { service, chains } = buildService(rows([ASSIGNMENT('a-1', { poolId: 'pool-1' })]));
    await service.listMyEvents(READER);
    const read = chains.get('referee_assignments');
    // The double ignores the projection: without this, a stored column could
    // come back into the read and every value below would still be right.
    expect(
      String(read?.select?.mock.calls[0]?.[0] ?? '')
        .replace(/\s+/g, ' ')
        .trim(),
    ).toBe(
      'id, role, event_id, pool_id, match_id, global_persons ( given_name, family_name ), ' +
        'events ( id, slug, name, start_date, end_date, status, timezone, event_kind, photo_mode ), ' +
        'pools ( name, phases ( type, config_json, tournaments ( id, name ) ) ), ' +
        'matches ( bracket_slot_id, pools ( name, phases ( type, config_json, tournaments ( id, name ) ) ), ' +
        'phases ( type, config_json, tournaments ( id, name ) ), lices ( name, venues ( name ) ) ), ' +
        'lices ( name, venues ( name ) )',
    );
    expect(read?.order).not.toHaveBeenCalled();
  });

  it('names the referee as the public pages do, and nobody when no name is known', async () => {
    windowsAre({});
    const named = (id: string, global_persons: unknown) => ({
      ...ASSIGNMENT(id, { poolId: 'pool-1' }),
      global_persons,
    });
    const { service } = buildService(
      rows([
        named('one', { given_name: 'Rita', family_name: 'Ref' }),
        // The public page trims each part, and "You" is found by the name.
        named('spaces', { given_name: 'Rita ', family_name: ' Ref' }),
        named('list', [{ given_name: null, family_name: 'Ref' }]),
        named('blank', { given_name: null, family_name: null }),
        named('none', null),
      ]),
    );
    const events = await service.listMyEvents(READER);
    expect(events[0]!.refereeOf.map((r) => r.refereeName)).toEqual([
      'Rita Ref',
      'Rita Ref',
      'Ref',
      null,
      null,
    ]);
  });

  it("hands the helper each duty's own Event and scope, and the service's logger", async () => {
    windowsAre({});
    const { service } = buildService(
      rows([
        ASSIGNMENT('pool-duty', { eventId: 'e-1', poolId: 'pool-1' }),
        ASSIGNMENT('bout-duty', { eventId: 'e-2', matchId: 'm-7' }),
      ]),
    );
    await service.listMyEvents(READER);
    expect(dutyWindows).toHaveBeenCalledTimes(1);
    expect(dutyWindows.mock.calls[0]?.[1]).toBeInstanceOf(Logger);
    expect(dutyWindows.mock.calls[0]?.[2]).toEqual([
      { id: 'pool-duty', eventId: 'e-1', matchId: null, poolId: 'pool-1' },
      { id: 'bout-duty', eventId: 'e-2', matchId: 'm-7', poolId: null },
    ]);
  });

  it('asks for no time on a duty in an Event the list hides', async () => {
    windowsAre({});
    const hidden = { ...ASSIGNMENT('in-test-event', { eventId: 'e-test' }) };
    hidden.events = { ...hidden.events, event_kind: 'test' };
    const { service } = buildService(rows([hidden, ASSIGNMENT('shown', { poolId: 'pool-1' })]));
    await service.listMyEvents(READER);
    expect(dutyWindows.mock.calls[0]?.[2]?.map((duty) => duty.id)).toEqual(['shown']);
  });

  it('exposes the assignment id so the UI has a stable key per duty', async () => {
    windowsAre({ 'a-1': ['2027-05-22T13:00:00.000Z', null] });
    const { service } = buildService(rows([ASSIGNMENT('a-1'), ASSIGNMENT('a-2')]));
    const events = await service.listMyEvents(READER);
    expect(events[0]!.refereeOf.map((r) => r.id)).toEqual(['a-1', 'a-2']);
  });

  it('orders duties given in heap order by their computed start, undated last', async () => {
    windowsAre({
      'qf-late': ['2027-05-23T13:21:00.000Z', '2027-05-23T13:29:00.000Z'],
      pool: ['2027-05-22T13:00:00.000Z', '2027-05-22T14:05:00.000Z'],
      'qf-early': ['2027-05-23T09:11:00.000Z', null],
    });
    const { service } = buildService(
      rows([ASSIGNMENT('tbd'), ASSIGNMENT('qf-late'), ASSIGNMENT('pool'), ASSIGNMENT('qf-early')]),
    );
    const events = await service.listMyEvents(READER);
    expect(events[0]!.refereeOf.map((r) => [r.id, r.startsAt, r.endsAt])).toEqual([
      ['pool', '2027-05-22T13:00:00.000Z', '2027-05-22T14:05:00.000Z'],
      ['qf-early', '2027-05-23T09:11:00.000Z', null],
      ['qf-late', '2027-05-23T13:21:00.000Z', '2027-05-23T13:29:00.000Z'],
      ['tbd', null, null],
    ]);
  });

  it("names a Swiss duty's round, looked up by the duty's own Match and no other", async () => {
    windowsAre({});
    const swiss = {
      ...ASSIGNMENT('swiss-duty', { matchId: 'm-sw' }),
      matches: {
        bracket_slot_id: null,
        pools: null,
        phases: { type: 'swiss', config_json: null, tournaments: { name: 'Open' } },
        lices: null,
      },
    };
    const poolBout = {
      ...ASSIGNMENT('pool-bout-duty', { matchId: 'm-pool' }),
      matches: { ...swiss.matches, phases: { ...swiss.matches.phases, type: 'pool' } },
    };
    const { service, chains } = buildService(rows([swiss, poolBout]), [
      { id: 'm-sw', swiss_rounds: { round_number: 3 } },
    ]);

    const events = await service.listMyEvents(READER);

    expect(events[0]!.refereeOf.find((r) => r.id === 'swiss-duty')).toMatchObject({
      matchKind: 'swiss',
      swissRound: 3,
    });
    // The double answers whatever is asked: assert the lookup asked for this Match.
    const lookup = chains.get('matches');
    expect(lookup?.select).toHaveBeenCalledWith('id, swiss_rounds(round_number)');
    expect(lookup?.in).toHaveBeenCalledWith('id', ['m-sw']);
  });

  // The final of the winners bracket read "Final", and the grand final had no name.
  it('names the round of a double elimination by its section', async () => {
    windowsAre({});
    const duty = (id: string, slot: string) => ({
      ...ASSIGNMENT(id, { matchId: `m-${id}` }),
      matches: {
        bracket_slot_id: slot,
        pools: null,
        phases: {
          type: 'double_elim',
          config_json: { bracketSize: 8, wbRounds: 3, lbRounds: 4 },
          tournaments: { name: 'Open' },
        },
        lices: null,
      },
    });
    const { service } = buildService(
      rows([duty('winners', 's-3'), duty('grand', 's-8')]),
      [],
      [
        { id: 's-3', round: 3 },
        { id: 's-8', round: 8 },
      ],
    );
    const [event] = await service.listMyEvents(READER);
    expect(event!.refereeOf.map((r) => [r.id, r.matchKind, r.roundToken])).toEqual([
      ['winners', 'bracket', 'WBF'],
      ['grand', 'bracket', 'GF'],
    ]);
  });

  // Ruling 461: an unread duty list used to leave her Events out with a warning; a list one read
  // short told a referee "not your event" when she sent a photo.
  it('fails the list when the duties themselves cannot be read', async () => {
    windowsAre({});
    const { service } = buildService({ data: null, error: { message: 'column does not exist' } });
    await expect(service.listMyEvents(READER)).rejects.toThrow(
      'My events: referee duties not read: column does not exist',
    );
  });
});
