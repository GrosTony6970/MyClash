import { ForbiddenException } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { canReadTournament } from '../../../common/auth/competition-visibility';
import { failCall, lostOf } from '../../../common/testing/failing-call';
import { quietFailedCalls } from '../../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  type SupabaseRow,
} from '../../../common/testing/supabase-chain';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { eventPeople, registerEventPeople, type EventPeopleAnswer } from './event-people';

/**
 * `event_people`: the roster of the Lyon Open by name, and where each person is entered. The Event has
 * the Longsword Open, the Team Open (Léa is on Lyon Blades) and the Sabre Open, still a draft.
 */
const caller = { userId: 'user-1', email: 'marie@example.com', clientId: 'c' };
const id = (n: number) => `00000000-aaaa-4bbb-8ccc-${String(n).padStart(12, '0')}`;
const [EVENT, ORG, LONGSWORD, TEAMS, SABRE] = [1, 2, 10, 11, 12].map(id) as [
  string,
  string,
  string,
  string,
  string,
];
const [LEA, TOM, ANA, NILS] = [20, 21, 22, 23].map(id) as [string, string, string, string];

const person = (pid: string, given: string, family: string, club: string | null) => ({
  id: pid,
  event_id: EVENT,
  given_name: given,
  family_name: family,
  email: `${given}@example.com`.toLowerCase(),
  date_of_birth: '1990-01-01',
  clubs: club === null ? null : { name: club },
});
const tournament = (tid: string, name: string, address: string, status = 'published') => ({
  id: tid,
  event_id: EVENT,
  name,
  slug: address,
  status,
});
let next = 100;
const entry = (person_id: string, tournament_id: string, status: string) => ({
  id: id(next++),
  person_id,
  tournament_id,
  status,
});
const seat = (
  person_id: string | null,
  team: string,
  retired_at: string | null = null,
  out_status: string | null = null,
) => ({
  id: id(next++),
  person_id,
  tournament_id: TEAMS,
  retired_at,
  teams: { name: team, out_status },
});

const LYON_OPEN: Record<string, SupabaseRow[]> = {
  persons: [
    person(LEA, 'Léa', 'Roux', 'Lyon AMHE'),
    person(TOM, 'Tom', 'Berger', 'Salle Test'),
    person(ANA, 'Ana', 'Costa', null),
    person(NILS, 'Nils', 'Dahl', 'Salle Test'),
  ],
  tournaments: [
    tournament(LONGSWORD, 'Longsword Open', 'longsword-open'),
    tournament(TEAMS, 'Team Open', 'team-open'),
    tournament(SABRE, 'Sabre Open', 'sabre-open', 'draft'),
  ],
  registrations: [
    entry(TOM, SABRE, 'waitlist'),
    entry(TOM, LONGSWORD, 'checked_in'),
    entry(LEA, LONGSWORD, 'withdrawn'),
    entry(NILS, SABRE, 'registered'),
  ],
  team_slots: [
    seat(LEA, 'Lyon Blades'),
    seat(null, 'Lyon Blades'),
    seat(ANA, 'Rennes', '2026-12-01T10:00:00Z'),
  ],
};

function world(over: Record<string, SupabaseRow[]> = {}, member = true, status = 'published') {
  const event = { id: EVENT, name: 'Lyon Open', slug: 'lyon-open', status, organization_id: ORG };
  const tables = { events: [{ ...event, event_kind: 'real' }], ...LYON_OPEN, ...over };
  const supabase = mockSupabase(
    Object.fromEntries(Object.entries(tables).map(([table, rows]) => [table, { rows }])),
  );
  const assertOrgRole = vi.fn(async () => {
    if (!member) throw new ForbiddenException();
    return 'read_only';
  });
  const deps = { supabase, orgs: { assertOrgRole } } as never;
  return { supabase, assertOrgRole, deps };
}

const ask = (deps: never, args: object = {}) =>
  eventPeople({ event: 'lyon-open', ...args }, caller, deps) as Promise<EventPeopleAnswer>;
const names = (answer: EventPeopleAnswer) => answer.people.map(({ name }) => name);

afterEach(() => vi.restoreAllMocks());

describe('event_people', () => {
  it('lists the roster by family name, each person with their entries, hidden Tournaments too', async () => {
    const { deps, supabase } = world();
    const answer = await ask(deps);

    expect(answer).toEqual({
      event: 'Lyon Open',
      total: 4,
      people: [
        {
          name: 'Tom Berger',
          club: 'Salle Test',
          tournaments: [
            { name: 'Longsword Open', slug: 'longsword-open', status: 'checked_in' },
            { name: 'Sabre Open', slug: 'sabre-open', status: 'waitlist' },
          ],
        },
        // She left Rennes, so she is in no Tournament.
        { name: 'Ana Costa', club: null, tournaments: [] },
        {
          name: 'Nils Dahl',
          club: 'Salle Test',
          tournaments: [{ name: 'Sabre Open', slug: 'sabre-open', status: 'registered' }],
        },
        {
          name: 'Léa Roux',
          club: 'Lyon AMHE',
          tournaments: [
            { name: 'Longsword Open', slug: 'longsword-open', status: 'withdrawn' },
            { name: 'Team Open', slug: 'team-open', team: 'Lyon Blades' },
          ],
        },
      ],
    });
    expectNoRawIds(answer);
    expect(JSON.stringify(answer)).not.toMatch(/@|1990/);

    // Each list whole, by id, of this Event only; no address and no birth date is even read.
    const { from } = supabase;
    expect(selectsFor(from, 'persons')[0]).toBe('id, given_name, family_name, clubs ( name )');
    expect(selectsFor(from, 'tournaments')).toEqual(['id, name, slug']);
    expect(selectsFor(from, 'registrations')[0]).toBe('id, person_id, tournament_id, status');
    expect(selectsFor(from, 'team_slots')[0]).toBe(
      'id, person_id, tournament_id, teams ( name, out_status )',
    );
    expect(filtersFor(from, 'persons', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(filtersFor(from, 'tournaments', 'eq')).toEqual([['event_id', EVENT]]);
    const ids = ['tournament_id', [LONGSWORD, SABRE, TEAMS]];
    expect(filtersFor(from, 'registrations', 'in')[0]).toEqual(ids);
    expect(filtersFor(from, 'team_slots', 'in')[0]).toEqual(ids);
    expect(filtersFor(from, 'team_slots', 'is')[0]).toEqual(['retired_at', null]);
    expect(filtersFor(from, 'team_slots', 'not')[0]).toEqual(['person_id', 'is', null]);
    for (const table of ['persons', 'registrations', 'team_slots']) {
      expect(filtersFor(from, table, 'order')[0], table).toEqual(['id']);
    }
  });

  // The roster's bar and the public Tournament gate ask one role: who passes the first sees every
  // Tournament through the second, so a hidden one shown here is no leak.
  it('shows a hidden Tournament to a member, as the public Tournament gate does', async () => {
    const { deps, assertOrgRole } = world();
    expect(await ask(deps, { tournament: 'sabre-open' })).toMatchObject({ total: 2 });
    expect(assertOrgRole.mock.calls).toEqual([[ORG, 'user-1', 'read_only']]);

    const events = { id: EVENT, status: 'published', organization_id: ORG, event_kind: 'real' };
    const asGate = mockSupabase({
      tournaments: { rows: [{ id: SABRE, status: 'draft', events }] },
    });
    const reader = { userId: 'user-1', staff: null };
    const orgs = { assertOrgRole };
    expect(await canReadTournament({ supabase: asGate, orgs } as never, SABRE, reader)).toBe(true);
    expect(assertOrgRole).toHaveBeenLastCalledWith(ORG, 'user-1', 'read_only');
  });

  it('refuses somebody who is not of the club, at a public Event, and reads nobody', async () => {
    const { deps, supabase } = world({}, false);
    expect(await ask(deps)).toEqual({
      refusal: "Only the organisation's members can see who is on Lyon Open.",
    });
    expect(selectsFor(supabase.from, 'persons')).toEqual([]);
    expect(selectsFor(supabase.from, 'tournaments')).toEqual([]);
  });

  it('says no such Event of a hidden one to a stranger, and of an unknown one', async () => {
    const refusal = { refusal: 'No Event "lyon-open" that you can see.' };
    expect(await ask(world({}, false, 'draft').deps)).toEqual(refusal);
    expect(await ask(world().deps, { event: 'nowhere' })).toEqual({
      refusal: 'No Event "nowhere" that you can see.',
    });
  });

  it.each(['withdrawn', 'disqualified'])(
    'says that the team of a person is out: %s',
    async (out) => {
      const { deps } = world({ team_slots: [seat(ANA, 'Rennes', null, out)] });
      const { people } = await ask(deps, { tournament: 'team-open' });
      expect(people).toEqual([
        {
          name: 'Ana Costa',
          club: null,
          tournaments: [{ name: 'Team Open', slug: 'team-open', team: 'Rennes', status: out }],
        },
      ]);
    },
  );

  it('a Tournament of no such slug is refused, never an empty list', async () => {
    expect(await ask(world().deps, { tournament: 'rapier-open' })).toEqual({
      refusal: 'No Tournament "rapier-open" at Lyon Open that you can see.',
    });
  });

  it('by Tournament: who is in it, whatever their status, a team’s members too', async () => {
    const { deps } = world();
    expect(names(await ask(deps, { tournament: 'longsword-open' }))).toEqual([
      'Tom Berger',
      'Léa Roux',
    ]);
    expect(names(await ask(deps, { tournament: 'team-open' }))).toEqual(['Léa Roux']);
  });

  it.each([
    ['lea', ['Léa Roux']],
    ['ROUX L', ['Léa Roux']],
    ['Tom B', ['Tom Berger']],
    [' salle ', ['Tom Berger', 'Nils Dahl']],
    ['nobody', []],
  ])('by a part of a name or a club: %s', async (search, found) => {
    const answer = await ask(world().deps, { search });
    expect(names(answer)).toEqual(found);
    expect(answer.total).toBe(found.length);
  });

  it('counts everybody before the page it answers', async () => {
    const { deps } = world();
    const page = await ask(deps, { limit: 2, offset: 1 });
    expect(page.total).toBe(4);
    expect(names(page)).toEqual(['Ana Costa', 'Nils Dahl']);
    expect(await ask(deps, { offset: 9 })).toMatchObject({ total: 4, people: [] });
  });

  it('two people of one name keep one order, so two pages never hold one of them twice', async () => {
    const persons = [person(TOM, 'Jean', 'Martin', 'B'), person(LEA, 'Jean', 'Martin', 'A')];
    const { deps } = world({ persons });
    const clubs = async (offset: number) =>
      (await ask(deps, { limit: 1, offset })).people.map(({ club }) => club);
    expect([await clubs(0), await clubs(1)]).toEqual([['A'], ['B']]);
  });

  // PostgREST can cut a read at 1000 rows: read once, the 1001st would be missing or in no Tournament.
  it('reads a roster and its entries past 1000 rows', async () => {
    const ids = Array.from({ length: 1001 }, (_, n) => id(1000 + n));
    const { deps } = world({
      persons: ids.map((pid, n) => person(pid, 'Fighter', String(n).padStart(4, '0'), null)),
      registrations: ids.map((pid) => entry(pid, LONGSWORD, 'registered')),
    });
    const last = await ask(deps, { offset: 1000 });
    expect(last.total).toBe(1001);
    expect(last.people[0]?.tournaments).toHaveLength(1);
  });

  it('a name, a club, a team or a Tournament that holds an id or an address is null', async () => {
    const answer = await ask(
      world({
        persons: [
          person(LEA, 'lea@example.com', 'Roux', `Club ${ORG}`),
          person(TOM, 'Tom', ORG, 'tom@example.org'),
        ],
        tournaments: [tournament(TEAMS, `Team ${TEAMS}`, 'team-open')],
        registrations: [],
        team_slots: [seat(LEA, 'lea@example.com')],
      }).deps,
    );
    expect(answer.people).toContainEqual({
      name: null,
      club: null,
      tournaments: [{ name: null, slug: 'team-open', team: null }],
    });
    expect(answer.people).toHaveLength(2);
    expectNoRawIds(answer);
    expect(JSON.stringify(answer)).not.toContain('@');
  });

  it.each(['persons', 'tournaments', 'registrations', 'team_slots'])(
    'a failed read of %s is a failure, never a shorter list',
    async (table) => {
      quietFailedCalls();
      const { deps, supabase } = world();
      failCall(supabase.from, { table, verb: 'select' });
      await expect(ask(deps)).rejects.toThrow(lostOf(`the read of ${table}`));
    },
  );

  it('is a read: read-only mode keeps it', () => {
    const registered = vi.spyOn(McpServer.prototype, 'registerTool');
    registerEventPeople(new McpServer({ name: 't', version: '0' }), caller, world().deps);
    expect(registered).toHaveBeenCalledExactlyOnceWith(
      'event_people',
      expect.objectContaining({ annotations: { readOnlyHint: true, openWorldHint: false } }),
      expect.any(Function),
    );
  });
});
