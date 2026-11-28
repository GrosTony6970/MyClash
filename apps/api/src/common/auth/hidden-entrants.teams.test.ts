/**
 * A named member of a team is an entrant (slice 1c-2a, call 12): the people a draft team Tournament
 * names are hidden from the public like the entrants of a draft individual Tournament (ruling 129).
 * Any `team_slots` row in a hidden Tournament makes a draft entry, a retired one included. Only a
 * LIVE row (`retired_at` null) in a Tournament that is not hidden keeps someone findable: a team has
 * no status. The checks run for real over seeded tables, through the persons lookup, the person
 * page and `hiddenEntrantIds` itself.
 */
import 'reflect-metadata';
import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { LookupController } from '../../modules/persons/lookup.controller';
import { CsvImportService } from '../../modules/persons/csv-import.service';
import { OrganizationsService } from '../../modules/organizations/organizations.service';
import { IN_LIST_MAX, READ_PAGE } from '../postgrest-in-list';
import { filtersFor, mockSupabase, selectsFor, type TableSeed } from '../testing/supabase-chain';
import { THE_PUBLIC } from './competition-visibility';
import { readEventPerson } from './event-person-gate';
import { hiddenEntrantIds } from './hidden-entrants';

const EVENT = { id: 'e1', status: 'published', organization_id: 'org-a', event_kind: 'standard' };

const person = (id: string, family: string) => ({
  id,
  event_id: 'e1',
  given_name: id,
  family_name: family,
  email: `${id}@example.com`,
  claimed_by_user_id: null,
  global_person_id: `gp-${id}`,
  clubs: { name: 'Salle Nord' },
});
const slot = (personId: string, tournamentId: string, retired = false) => ({
  id: `s-${personId}-${tournamentId}`,
  team_id: `team-${tournamentId}`,
  tournament_id: tournamentId,
  person_id: personId,
  retired_at: retired ? '2026-11-01T00:00:00Z' : null,
});

const PERSONS = [
  person('p-ann', 'Archer'), // a live slot in the public team Tournament
  person('p-bea', 'Blake'), // a slot in the draft team Tournament only
  person('p-cal', 'Cole'), // the draft one, and a live slot in the public one
  person('p-dan', 'Drew'), // the draft one, and only a RETIRED slot in the public one
  person('p-eve', 'Evans'), // a retired slot in the draft team Tournament only
  person('p-fay', 'Ford'), // no slot at all
];

const TABLES = {
  events: { rows: [EVENT] },
  tournaments: {
    rows: [
      { id: 't-open', event_id: 'e1', status: 'published' },
      { id: 't-secret', event_id: 'e1', status: 'draft' },
    ],
  },
  persons: { rows: PERSONS },
  registrations: { rows: [] },
  team_slots: {
    rows: [
      slot('p-ann', 't-open'),
      slot('p-bea', 't-secret'),
      slot('p-cal', 't-secret'),
      slot('p-cal', 't-open'),
      slot('p-dan', 't-secret'),
      slot('p-dan', 't-open', true),
      slot('p-eve', 't-secret', true),
    ],
  },
  event_referees: { rows: [] },
  event_instructors: { rows: [] },
  organization_members: { rows: [] },
  event_staff_accounts: { rows: [] },
};

function seed(tables: Record<string, TableSeed> = {}) {
  return mockSupabase({ ...TABLES, ...tables } as Record<string, TableSeed>);
}
const depsOf = (db: ReturnType<typeof mockSupabase>) =>
  ({ supabase: { service: db.service } }) as never;

async function lookupFamilies(db: ReturnType<typeof mockSupabase>) {
  const rpc = vi.fn(async (_name: string, args: { p_event_id: string; p_limit: number }) => {
    const { data } = await db.service.from('persons').select('*').eq('event_id', args.p_event_id);
    const hits = ((data ?? []) as typeof PERSONS).slice(0, args.p_limit);
    return {
      data: hits.map((p) => ({ ...p, club_label: p.clubs.name, masked_email: 'x***@e***.com' })),
      error: null,
    };
  });
  const supabase = { service: { from: db.service.from, rpc } };
  const controller = new LookupController(
    supabase as never,
    new CsvImportService(),
    new OrganizationsService(supabase as never),
  );
  const shown = await controller.lookup('e1', {}, { headers: {} } as never);
  return shown.map((row) => row.family_name);
}

describe('a named member of a draft team Tournament is hidden from the public', () => {
  it('leaves the lookup without the draft-only members, a retired slot included', async () => {
    const db = seed();
    // Blake and Evans are named in the draft alone; Cole has a live slot in the public one, and
    // Drew only a retired one. Ford has no slot (a Workshop attendee).
    expect(await lookupFamilies(db)).toEqual(['Archer', 'Cole', 'Ford']);
  });

  it('answers the person page of a draft-only member as an unknown person', async () => {
    const reads = (id: string) =>
      readEventPerson(depsOf(seed()), 'e1', id, THE_PUBLIC, 'id, given_name');
    for (const hidden of ['p-bea', 'p-dan', 'p-eve']) {
      await expect(reads(hidden), hidden).rejects.toBeInstanceOf(NotFoundException);
    }
    for (const shown of ['p-ann', 'p-cal', 'p-fay']) {
      await expect(reads(shown), shown).resolves.toMatchObject({ person: { id: shown } });
    }
  });

  it('keeps a member who referees the Event: public through the role (ruling 167)', async () => {
    const db = seed({ event_referees: { rows: [{ event_id: 'e1', person_id: 'gp-p-bea' }] } });
    expect(await lookupFamilies(db)).toEqual(['Archer', 'Blake', 'Cole', 'Ford']);
  });

  it('leaves a member who is also a live Registration in a public Tournament findable', async () => {
    const db = seed({
      registrations: {
        rows: [
          { id: 'r-1', person_id: 'p-bea', tournament_id: 't-open', status: 'registered' },
          { id: 'r-2', person_id: 'p-eve', tournament_id: 't-open', status: 'withdrawn' },
        ],
      },
    });
    const hidden = await hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC);
    expect([...hidden].sort()).toEqual(['p-dan', 'p-eve']);
  });

  it('reads the team slots whole: every select string, every list, live only elsewhere', async () => {
    const db = seed();
    const hidden = await hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC);

    expect([...hidden].sort()).toEqual(['p-bea', 'p-dan', 'p-eve']);
    // Page 1 asks no cursor; each read ends on an empty page, so each runs twice.
    expect(selectsFor(db.from, 'team_slots')).toEqual(
      Array(4).fill('id, person_id, tournament_id'),
    );
    expect(filtersFor(db.from, 'team_slots', 'in')).toEqual([
      ['tournament_id', ['t-secret']],
      ['tournament_id', ['t-secret']],
      ['person_id', ['p-bea', 'p-cal', 'p-dan', 'p-eve']],
      ['person_id', ['p-bea', 'p-cal', 'p-dan', 'p-eve']],
    ]);
    // Only the "elsewhere" read is narrowed to live rows: a retired row in a hidden one still counts.
    expect(filtersFor(db.from, 'team_slots', 'is')).toEqual([
      ['retired_at', null],
      ['retired_at', null],
    ]);
    expect(filtersFor(db.from, 'team_slots', 'limit')).toEqual(Array(4).fill([READ_PAGE]));
  });

  // The paging owner's contract (`read-every-row-by-id.ts`): the caller orders by id and sends the
  // last id read as the cursor, or a row can be skipped and a draft member stays findable.
  it('pages each team read by id: ordered, and the second page after the last id of the first', async () => {
    const db = seed();
    await hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC);

    expect(filtersFor(db.from, 'team_slots', 'order')).toEqual(Array(4).fill(['id']));
    // Page 1 of each read has no cursor; page 2 follows the last row of page 1 (the draft read,
    // then the live-elsewhere read).
    expect(filtersFor(db.from, 'team_slots', 'gt')).toEqual([
      ['id', 's-p-eve-t-secret'],
      ['id', 's-p-dan-t-secret'],
    ]);
  });

  it('reads as the public: nothing hidden from her means no team slot read', async () => {
    const db = seed({
      tournaments: { rows: [{ id: 't-open', event_id: 'e1', status: 'published' }] },
    });
    expect((await hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC)).size).toBe(0);
    expect(selectsFor(db.from, 'team_slots')).toEqual([]);
  });

  it('raises when the team read fails: never "no team rows"', async () => {
    const db = seed({ team_slots: { data: null, error: { message: 'connection reset' } } });
    await expect(hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC)).rejects.toThrow(
      'team slots read failed: connection reset',
    );
  });

  it('splits a long list of members into pieces a .in() list may be', async () => {
    const many = Array.from(
      { length: IN_LIST_MAX + 5 },
      (_, n) => `p-${String(n).padStart(4, '0')}`,
    );
    const db = seed({
      persons: { rows: many.map((id) => person(id, id)) },
      team_slots: { rows: many.map((id) => slot(id, 't-secret')) },
    });

    const hidden = await hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC);

    expect(hidden.size).toBe(many.length);
    const lists = filtersFor(db.from, 'team_slots', 'in')
      .filter(([column]) => column === 'person_id')
      .map(([, list]) => (list as string[]).length);
    expect(lists.length).toBeGreaterThan(0);
    for (const length of lists) expect(length).toBeLessThanOrEqual(IN_LIST_MAX);
    // Every piece is read: the pieces of the member list together hold every member, once.
    const members = filtersFor(db.from, 'team_slots', 'in')
      .filter(([column]) => column === 'person_id')
      .flatMap(([, list]) => list as string[]);
    expect([...new Set(members)].sort()).toEqual(many);
  });

  it('reads past a full page: more than a thousand members are all hidden', async () => {
    const many = Array.from({ length: READ_PAGE + 3 }, (_, n) => `p-${String(n).padStart(5, '0')}`);
    const db = seed({
      persons: { rows: many.map((id) => person(id, id)) },
      team_slots: { rows: many.map((id) => slot(id, 't-secret')) },
    });

    const hidden = await hiddenEntrantIds(depsOf(db), EVENT, THE_PUBLIC);

    expect(hidden.size).toBe(many.length);
  });
});
