/**
 * The query and the authorization. Row-to-payload mapping is tested against the
 * pure module in ./referee-match-assignments.test.ts.
 *
 * Chains are dispatched BY TABLE NAME rather than by call order. An ordered
 * `mockReturnValueOnce` sequence silently desyncs the moment a query is added or
 * reordered, and then asserts against the wrong response while still passing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { RefereeMatchAssignmentsService } from './referee-match-assignments.service';
import type { OrganizationsService } from '../organizations/organizations.service';
import type { SupabaseService } from '../supabase/supabase.service';
import type { SettingsService } from './settings.service';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';

// This file drives failed reads on purpose: their Database log lines are not news.
beforeEach(quietFailedCalls);

const fromMock = vi.fn();
const assertOrgRole = vi.fn();
const getSettings = vi.fn();

/** A chain whose terminal `await` resolves to `result`. */
function chain(result: unknown) {
  const node: Record<string, unknown> = {
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve),
  };
  for (const key of ['select', 'eq', 'in', 'limit', 'order']) {
    node[key] = vi.fn().mockReturnValue(node);
  }
  // The paged reads ask for the page after the last id: that one is empty.
  node['gt'] = vi.fn(() => ({
    limit: () => ({
      then: (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null }),
    }),
  }));
  return node;
}

function makeService(tables: Record<string, unknown>): RefereeMatchAssignmentsService {
  fromMock.mockImplementation((table: string) => tables[table] ?? chain({ data: [], error: null }));
  return new RefereeMatchAssignmentsService(
    { service: { from: fromMock } } as unknown as SupabaseService,
    { assertOrgRole } as unknown as OrganizationsService,
    { getSettings } as unknown as SettingsService,
  );
}

const EVENT_ROW = chain({ data: { organization_id: 'org-1' }, error: null });

/** `orgIdForEvent` reads through `.maybeSingle()`, unlike the list queries. */
function eventChain() {
  const node = EVENT_ROW as Record<string, unknown>;
  node['maybeSingle'] = vi
    .fn()
    .mockResolvedValue({ data: { organization_id: 'org-1' }, error: null });
  return node;
}

beforeEach(() => {
  fromMock.mockReset();
  assertOrgRole.mockReset();
  assertOrgRole.mockResolvedValue(undefined);
  getSettings.mockReset();
  getSettings.mockResolvedValue({
    enableOwnPoolRule: true,
    enableOwnPoolSpanRule: false,
    enableTwoRolesRule: true,
    workshopConflictWarning: true,
    enforceRefereeNoBackToBack: true,
    refereeRestMinSlots: 2,
    maxBoutsPerDay: 9,
  });
});

describe('RefereeMatchAssignmentsService', () => {
  it('requires organisation membership before reading anything', async () => {
    assertOrgRole.mockRejectedValue(new ForbiddenException('not a member'));
    const service = makeService({ events: eventChain() });

    await expect(service.getForEvent('event-1', 'user-9')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  /**
   * `read_only` is the floor of the hierarchy — any member. A higher bar would
   * hide the banner from the very people who staff the event, and a lower one
   * does not exist.
   */
  it('asserts the caller is a member at the read_only floor', async () => {
    const service = makeService({ events: eventChain() });

    await service.getForEvent('event-1', 'user-1');

    expect(assertOrgRole).toHaveBeenCalledWith('org-1', 'user-1', 'read_only');
  });

  it("reads both scopes' duties, the event-wide registration map and the amber switches", async () => {
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({
        data: [
          {
            id: 'd-1',
            scope_type: 'match',
            match_id: 'm-1',
            pool_id: null,
            role: 'head',
            conflicts_jsonb: [],
            global_persons: { id: 'gp-1', given_name: 'Ada', family_name: 'Lovelace' },
          },
          {
            id: 'd-2',
            scope_type: 'pool',
            match_id: null,
            pool_id: 'pool-a',
            role: 'table',
            conflicts_jsonb: [{ code: 'own_pool', label: 'Longsword · A' }],
            global_persons: { id: 'gp-1', given_name: 'Ada', family_name: 'Lovelace' },
          },
        ],
        error: null,
      }),
      tournaments: chain({ data: [{ id: 't-1' }, { id: 't-2' }], error: null }),
      registrations: chain({
        data: [
          { id: 'reg-1', persons: { id: 'p-1', global_person_id: 'gp-1', given_name: 'Ada' } },
        ],
        error: null,
      }),
    });

    const payload = await service.getForEvent('event-1', 'user-1');

    expect(payload.assignments).toEqual([
      {
        scopeType: 'match',
        matchId: 'm-1',
        poolId: null,
        personId: 'gp-1',
        personName: 'Ada Lovelace',
        role: 'head',
        confirmedReasons: [],
      },
      {
        scopeType: 'pool',
        matchId: null,
        poolId: 'pool-a',
        personId: 'gp-1',
        personName: 'Ada Lovelace',
        role: 'table',
        confirmedReasons: [{ code: 'own_pool', label: 'Longsword · A' }],
      },
    ]);
    expect(payload.registrations).toEqual([
      { registrationId: 'reg-1', personId: 'gp-1', personName: 'Ada' },
    ]);
    expect(payload.rules).toEqual({
      ownPool: true,
      ownPoolSpan: false,
      twoRoles: true,
      attendWorkshop: true,
      restSlots: 2,
      maxBoutsPerDay: 9,
    });
    expect(getSettings).toHaveBeenCalledWith('event-1');
  });

  /**
   * A referee crossing from one tournament's pool to another's bracket is the
   * case most likely to be missed by eye, so the registration map has to span
   * every tournament of the event rather than one.
   */
  it('scopes registrations to every tournament of the event', async () => {
    const registrations = chain({ data: [], error: null });
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({ data: [], error: null }),
      tournaments: chain({ data: [{ id: 't-1' }, { id: 't-2' }], error: null }),
      registrations,
    });

    await service.getForEvent('event-1', 'user-1');

    expect(registrations['in']).toHaveBeenCalledWith('tournament_id', ['t-1', 't-2']);
  });

  it('reads the Pool crews and the bout crews, never a piste-scoped row', async () => {
    const assignments = chain({ data: [], error: null });
    const service = makeService({
      events: eventChain(),
      referee_assignments: assignments,
      tournaments: chain({ data: [], error: null }),
    });

    await service.getForEvent('event-1', 'user-1');

    expect(assignments['in']).toHaveBeenCalledWith('scope_type', ['match', 'pool']);
    expect(assignments['eq']).not.toHaveBeenCalledWith('scope_type', 'match');
    // The mock ignores the projection: each column the mapper reads is pinned by name.
    expect(assignments['select']).toHaveBeenCalledWith(
      'id, scope_type, match_id, pool_id, role, conflicts_jsonb, global_persons ( id, given_name, family_name, display_name )',
    );
  });

  /**
   * The id-space rule, pinned at the QUERY rather than only at the mapper.
   * Dropping `global_person_id` from the select leaves the column undefined, the
   * mapper drops every row as unidentifiable, and the payload comes back empty —
   * so the board simply never warns and looks perfectly healthy. Nothing about
   * that failure is visible without this assertion.
   */
  it('projects global_person_id and the names the roster has on the registration embed', async () => {
    const registrations = chain({ data: [], error: null });
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({ data: [], error: null }),
      tournaments: chain({ data: [{ id: 't-1' }], error: null }),
      registrations,
    });

    await service.getForEvent('event-1', 'user-1');

    // The whole string: the roster table has no `display_name`, and PostgREST refuses a read
    // that names a column a table does not have. The schedule board then had no referee check.
    expect(registrations['select']).toHaveBeenCalledWith(
      'id, persons ( id, global_person_id, given_name, family_name )',
    );
  });

  /** The other half of the same id-space: the referee side must embed
   *  `global_persons`, which is what `referee_assignments.person_id` points at. */
  it('embeds global_persons on the assignment side', async () => {
    const assignments = chain({ data: [], error: null });
    const service = makeService({
      events: eventChain(),
      referee_assignments: assignments,
      tournaments: chain({ data: [], error: null }),
    });

    await service.getForEvent('event-1', 'user-1');

    expect(assignments['select']).toHaveBeenCalledWith(expect.stringContaining('global_persons'));
  });

  it('skips the registration query for an event with no tournaments', async () => {
    const registrations = chain({ data: [], error: null });
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({ data: [], error: null }),
      tournaments: chain({ data: [], error: null }),
      registrations,
    });

    const payload = await service.getForEvent('event-1', 'user-1');

    expect(payload.registrations).toEqual([]);
    expect(payload.teamMembers).toEqual([]);
    expect(payload.sides).toEqual([]);
    expect(registrations['select']).not.toHaveBeenCalled();
  });

  const person = (given: string, globalPersonId: string | null) => ({
    given_name: given,
    family_name: 'X',
    global_person_id: globalPersonId,
  });
  const TEAMS = [
    {
      id: 'team-lyon',
      tournament_id: 't-1',
      name: 'Lyon',
      slug: 'lyon',
      size: 2,
      seed: null,
      color: null,
      logo_url: null,
      team_slots: [
        {
          position: 1,
          person_id: 'p-ann',
          is_captain: true,
          retired_at: null,
          persons: person('Ann', 'gp-ann'),
        },
        {
          position: null,
          person_id: 'p-res',
          is_captain: false,
          retired_at: null,
          persons: person('Res', 'gp-res'),
        },
        {
          position: 2,
          person_id: 'p-eve',
          is_captain: false,
          retired_at: null,
          persons: person('Eve', null),
        },
        {
          position: null,
          person_id: 'p-old',
          is_captain: false,
          retired_at: '2026-01-01',
          persons: person('Old', 'gp-old'),
        },
      ],
    },
  ];

  /**
   * A team side fights with every named member, a Reserve too (ruling 1106). A member with no
   * Global Person is left out — never under '' (two blanks would be one person).
   */
  it('hands the board the named members of every team of the event, by Global Person', async () => {
    const teams = chain({ data: TEAMS, error: null });
    // The paged read asks for the page after the last id: that one is empty.
    teams['gt'] = vi.fn().mockReturnValue(chain({ data: [], error: null }));
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({ data: [], error: null }),
      tournaments: chain({ data: [{ id: 't-1' }, { id: 't-2' }], error: null }),
      teams,
    });

    const payload = await service.getForEvent('event-1', 'user-1');

    expect(payload.teamMembers).toEqual([
      { teamId: 'team-lyon', personId: 'gp-ann', personName: 'Ann X' },
      { teamId: 'team-lyon', personId: 'gp-res', personName: 'Res X' },
    ]);
    // The mock ignores the projection: the whole string and the scope are pinned.
    expect(teams['select']).toHaveBeenCalledWith(
      'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))',
    );
    expect(teams['in']).toHaveBeenCalledWith('tournament_id', ['t-1', 't-2']);
  });

  /**
   * The person check's list (ruling 1105): every side, by Person of the Event. A member with no
   * Global Person is somebody here; a team with nobody named is listed with no people, or the
   * board would ask again and again for a side it never hears of.
   */
  it('hands the board every side and its people by Person of the Event, an empty team too', async () => {
    const empty = { ...TEAMS[0], id: 'team-empty', name: 'Empty', team_slots: [] };
    const teams = chain({ data: [TEAMS[0], empty], error: null });
    teams['gt'] = vi.fn().mockReturnValue(chain({ data: [], error: null }));
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({ data: [], error: null }),
      tournaments: chain({ data: [{ id: 't-1' }], error: null }),
      registrations: chain({
        data: [
          { id: 'reg-1', persons: { id: 'p-1', global_person_id: 'gp-1', given_name: 'Ada' } },
          { id: 'reg-2', persons: { id: 'p-2', global_person_id: null, given_name: 'Bea' } },
        ],
        error: null,
      }),
      teams,
    });

    const payload = await service.getForEvent('event-1', 'user-1');

    expect(payload.sides).toEqual([
      { sideId: 'reg-1', people: [{ personId: 'p-1', personName: 'Ada' }] },
      { sideId: 'reg-2', people: [{ personId: 'p-2', personName: 'Bea' }] },
      {
        sideId: 'team-lyon',
        people: [
          { personId: 'p-ann', personName: 'Ann X' },
          { personId: 'p-eve', personName: 'Eve X' },
          { personId: 'p-res', personName: 'Res X' },
        ],
      },
      { sideId: 'team-empty', people: [] },
    ]);
    // The referee half keeps its Global Person lists.
    expect(payload.registrations).toEqual([
      { registrationId: 'reg-1', personId: 'gp-1', personName: 'Ada' },
    ]);
  });

  it('fails in our words, not a clean board, when the teams cannot be read', async () => {
    const service = makeService({
      events: eventChain(),
      referee_assignments: chain({ data: [], error: null }),
      tournaments: chain({ data: [{ id: 't-1' }], error: null }),
      teams: chain({ data: null, error: { message: 'boom' } }),
    });

    await expect(service.getForEvent('event-1', 'user-1')).rejects.toThrow(
      'a paged read of the team rosters: no code',
    );
  });
});
