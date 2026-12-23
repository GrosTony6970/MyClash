/**
 * The Event's Participants page lists the team members (slice 4 plan, ruling 1246, call 22).
 *
 * Chloé fights only in the Team Open: no Registration holds her. She is listed with a
 * "Team Open · Lyon" entry, counted as registered, never as waiting. A Fighter in a team and an
 * individual Tournament is one row with two entries; a referee who fights only in a team is one
 * row. A draft team Tournament's members are hidden from the public, as its entrants are; a
 * retired member is not listed. These run the real EventsService over seeded tables, through the
 * controller.
 */
import 'reflect-metadata';
import { HttpException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  mockSupabase,
  queriedTables,
  selectsFor,
} from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

const EVENT_OPEN = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
/** Its only public Tournament is a team one: no Registration at all. */
const EVENT_TEAMS = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const event = (id: string, slug: string) => ({
  id,
  slug,
  status: 'published',
  organization_id: 'org-a',
  event_kind: 'standard',
});

const tournament = (
  id: string,
  event_id: string,
  name: string,
  status: string,
  entrant_kind: 'team' | 'individual',
) => ({
  id,
  event_id,
  slug: id,
  name,
  color: 'green',
  weapon: 'longsword',
  status,
  entrant_kind,
});

const person = (id: string, event_id: string, given: string, global: string | null) => ({
  id,
  event_id,
  given_name: given,
  family_name: 'Example',
  club_id: 'c-lyon',
  hema_ratings_id: `hr-${id}`,
  global_person_id: global,
  global_persons: null,
});

const slot = (personId: string, position: number | null, retired = false) => ({
  id: `s-${personId}`,
  position,
  person_id: personId,
  is_captain: false,
  retired_at: retired ? '2026-11-01T00:00:00Z' : null,
  persons: { given_name: personId, family_name: 'Example', global_person_id: null },
});

const team = (id: string, tournament_id: string, name: string, slots: unknown[]) => ({
  id,
  tournament_id,
  name,
  slug: id,
  size: 3,
  seed: null,
  color: null,
  logo_url: null,
  team_slots: slots,
});

const SEED: Parameters<typeof mockSupabase>[0] = {
  events: { rows: [event(EVENT_OPEN, 'open'), event(EVENT_TEAMS, 'teams-only')] },
  tournaments: {
    rows: [
      tournament('t-team', EVENT_OPEN, 'Team Open', 'published', 'team'),
      tournament('t-long', EVENT_OPEN, 'Longsword Open', 'published', 'individual'),
      tournament('t-draft-team', EVENT_OPEN, 'Draft Team Cup', 'draft', 'team'),
      tournament('t-solo', EVENT_TEAMS, 'Team Open', 'published', 'team'),
    ],
  },
  // Anna fights in Lyon and in the Longsword Open; nobody else holds a Registration.
  registrations: {
    rows: [
      {
        tournament_id: 't-long',
        person_id: 'p-anna',
        status: 'registered',
        waitlist_position: null,
      },
    ],
  },
  persons: {
    rows: [
      person('p-anna', EVENT_OPEN, 'Anna', 'gp-anna'),
      person('p-ben', EVENT_OPEN, 'Ben', 'gp-ben'),
      person('p-rita', EVENT_OPEN, 'Rita', 'gp-rita'),
      person('p-rex', EVENT_OPEN, 'Rex', 'gp-rex'),
      person('p-dana', EVENT_OPEN, 'Dana', 'gp-dana'),
      person('p-chloe', EVENT_TEAMS, 'Chloe', 'gp-chloe'),
    ],
  },
  teams: {
    rows: [
      // Rita left Lyon: a retired row. Rex referees and fights only here.
      team('lyon', 't-team', 'Lyon', [
        slot('p-anna', 1),
        slot('p-ben', 2),
        slot('p-rita', 3, true),
        slot('p-rex', null),
      ]),
      team('secret', 't-draft-team', 'Secret', [slot('p-dana', 1)]),
      team('lyon-solo', 't-solo', 'Lyon', [slot('p-chloe', 1)]),
    ],
  },
  clubs: { rows: [{ id: 'c-lyon', name: 'Salle Lyon', abbreviation: 'SL' }] },
  event_referees: { rows: [{ event_id: EVENT_OPEN, person_id: 'gp-rex' }] },
  event_instructors: { rows: [] },
  organization_members: {
    rows: [{ organization_id: 'org-a', user_id: 'u-member', role: 'read_only' }],
  },
  event_staff_accounts: { rows: [] },
};

let db: ReturnType<typeof mockSupabase>;
let controller: EventsController;

/** The ratings by weapon: Anna's and Chloé's Longsword ones, Anna's Sabre one. */
const RATINGS: Record<string, Array<[string, { weightedRating: number; rank: number }]>> = {
  longsword: [
    ['hr-p-anna', { weightedRating: 1500, rank: 12 }],
    ['hr-p-chloe', { weightedRating: 1400, rank: 30 }],
  ],
  sabre: [['hr-p-anna', { weightedRating: 1700, rank: 3 }]],
};
const resolveWeaponRatings = vi.fn(
  async (_ids: string[], _names: string[], weapons: string[]) =>
    new Map(
      weapons.map((weapon) => [
        weapon,
        { byId: new Map(RATINGS[weapon] ?? []), byName: new Map() },
      ]),
    ),
);

function build(overrides: Parameters<typeof mockSupabase>[0] = {}) {
  db = mockSupabase({ ...SEED, ...overrides });
  const orgs = new OrganizationsService(db as never);
  const events = new EventsService(
    db as never,
    orgs,
    {} as never,
    {} as never,
    undefined,
    undefined,
    { resolveWeaponRatings } as never,
  );
  controller = new EventsController(
    events,
    db as never,
    {} as never,
    {} as never,
    orgs,
    {} as never,
  );
}

beforeEach(() => build());

const req = (user?: string) =>
  ({
    headers: {},
    cookies: {},
    identity: user ? { kind: 'claimed', userId: user, email: null } : { kind: 'anonymous' },
    staffSession: null,
  }) as never;

type Row = {
  personId: string | null;
  globalPersonId: string;
  isReferee: boolean;
  tournaments: Array<{
    id: string;
    registrationState: string;
    team: { name: string; slug: string } | null;
  }>;
};

const list = async (slug: string, user?: string, includeStaff?: 'true') =>
  (await controller.listParticipants(slug, req(user), includeStaff)) as Row[];

/** Each row as `global:tournament[/team]+…`, sorted. */
const roster = (rows: Row[]) =>
  rows
    .map(
      (row) =>
        `${row.globalPersonId}:${row.tournaments
          .map((t) => (t.team ? `${t.id}/${t.team.slug}` : t.id))
          .sort()
          .join('+')}`,
    )
    .sort();

describe('GET /events/:eventSlug/participants lists the team members (ruling 1246)', () => {
  it('lists Chloé on an Event whose only public Tournament is a team one', async () => {
    const rows = await list('teams-only');
    expect(roster(rows)).toEqual(['gp-chloe:t-solo/lyon-solo']);
  });

  it('gives a team seat an active entry with its team, rated as an entrant is', async () => {
    const [chloe] = await list('teams-only');
    expect(chloe?.tournaments).toEqual([
      {
        id: 't-solo',
        slug: 't-solo',
        name: 'Team Open',
        color: 'green',
        registrationState: 'active',
        waitlistPosition: null,
        hemaRating: { weightedRating: 1400, rank: 30 },
        team: { name: 'Lyon', slug: 'lyon-solo' },
      },
    ]);
  });

  it("rates a team seat by its own Tournament's weapon", async () => {
    // The Team Open is a Sabre Tournament here; Anna's Longsword entry keeps its own rating.
    build({
      tournaments: {
        rows: [
          {
            ...tournament('t-team', EVENT_OPEN, 'Team Open', 'published', 'team'),
            weapon: 'sabre',
          },
          tournament('t-long', EVENT_OPEN, 'Longsword Open', 'published', 'individual'),
        ],
      },
    });
    const anna = (await list('open')).find((row) => row.globalPersonId === 'gp-anna');
    expect(anna?.tournaments).toEqual([
      expect.objectContaining({ id: 't-long', hemaRating: { weightedRating: 1500, rank: 12 } }),
      expect.objectContaining({ id: 't-team', hemaRating: { weightedRating: 1700, rank: 3 } }),
    ]);
  });

  it("lists Anna once, with her Registration's entry and her team's", async () => {
    const rows = await list('open');
    const anna = rows.filter((row) => row.globalPersonId === 'gp-anna');
    expect(anna).toHaveLength(1);
    expect(anna[0]?.tournaments).toEqual([
      expect.objectContaining({ id: 't-long', registrationState: 'active', team: null }),
      expect.objectContaining({ id: 't-team', team: { name: 'Lyon', slug: 'lyon' } }),
    ]);
  });

  it('keeps a referee who fights only in a team on one row, with the staff appended', async () => {
    const rows = await list('open', undefined, 'true');
    const rex = rows.filter((row) => row.globalPersonId === 'gp-rex');
    expect(rex).toHaveLength(1);
    expect(rex[0]).toMatchObject({ personId: 'p-rex', isReferee: true });
    expect(roster(rex)).toEqual(['gp-rex:t-team/lyon']);
  });

  it("hides a draft team Tournament's members from the public, and shows them to a club member", async () => {
    expect(roster(await list('open'))).toEqual([
      'gp-anna:t-long+t-team/lyon',
      'gp-ben:t-team/lyon',
      'gp-rex:t-team/lyon',
    ]);
    expect(roster(await list('open', 'u-member'))).toEqual([
      'gp-anna:t-long+t-team/lyon',
      'gp-ben:t-team/lyon',
      'gp-dana:t-draft-team/secret',
      'gp-rex:t-team/lyon',
    ]);
  });

  it('does not list a retired member', async () => {
    const rows = await list('open', 'u-member');
    expect(rows.map((row) => row.globalPersonId)).not.toContain('gp-rita');
  });

  it("reads the teams of the reader's team Tournaments only, and every column it uses", async () => {
    await list('open');
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      'id, slug, name, color, weapon, status, entrant_kind',
    ]);
    // `teamRostersOf`'s own select, on each page (a paged read ends on an empty page): the live
    // filter runs on `retired_at`, read here.
    expect(new Set(selectsFor(db.from, 'teams'))).toEqual(
      new Set([
        'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))',
      ]),
    );
    // The individual and the draft Tournament are not asked.
    expect(new Set(filtersFor(db.from, 'teams', 'in').map((args) => JSON.stringify(args)))).toEqual(
      new Set([JSON.stringify(['tournament_id', ['t-team']])]),
    );
    expect(selectsFor(db.from, 'persons')).toEqual([
      'id, given_name, family_name, club_id, hema_ratings_id, global_person_id, global_persons(hema_ratings_id)',
    ]);
    // The members join the entrants in the one Persons read.
    const [[, personIds]] = filtersFor(db.from, 'persons', 'in') as [[string, string[]]];
    expect([...personIds].sort()).toEqual(['p-anna', 'p-ben', 'p-rex']);
  });

  it('reads no team on an Event with no team Tournament', async () => {
    build({
      tournaments: {
        rows: [tournament('t-long', EVENT_OPEN, 'Longsword', 'published', 'individual')],
      },
    });
    await list('open');
    expect(selectsFor(db.from, 'teams')).toEqual([]);
  });

  // Ruling 1367: Marc withdrew Lyon. Its members leave the list and the count, as a withdrawn
  // Fighter does; Paris's stay. The Teams tab and the team page still show Lyon, marked (1343):
  // `teams/public-teams.out-status.test.ts`.
  it("leaves an out team's members out of the list and the count; a team still in stays", async () => {
    build({
      persons: {
        rows: [
          person('p-anna', EVENT_OPEN, 'Anna', 'gp-anna'),
          person('p-ben', EVENT_OPEN, 'Ben', 'gp-ben'),
          person('p-rex', EVENT_OPEN, 'Rex', 'gp-rex'),
          person('p-paul', EVENT_OPEN, 'Paul', 'gp-paul'),
          person('p-pia', EVENT_OPEN, 'Pia', 'gp-pia'),
        ],
      },
      teams: {
        rows: [
          {
            ...team('lyon', 't-team', 'Lyon', [
              slot('p-anna', 1),
              slot('p-ben', 2),
              slot('p-rex', null),
            ]),
            out_status: 'withdrawn',
          },
          team('paris', 't-team', 'Paris', [slot('p-paul', 1), slot('p-pia', 2)]),
        ],
      },
    });

    const rows = await list('open');

    // Base: Anna with t-team/lyon too, Ben and Rex listed.
    expect(roster(rows)).toEqual(['gp-anna:t-long', 'gp-paul:t-team/paris', 'gp-pia:t-team/paris']);
    // The Event home counts a row with an active entry. Base: 5.
    const active = rows.filter((row) =>
      row.tournaments.some((t) => t.registrationState === 'active'),
    );
    expect(active).toHaveLength(3);
    // No new read: the one roster read, as before (a page, then the empty one), each read once.
    const ROSTER =
      'id, tournament_id, name, slug, size, seed, color, logo_url, out_status, team_slots(id, position, person_id, is_captain, retired_at, persons(given_name, family_name, global_person_id, hema_ratings_id, global_persons(hema_ratings_id)))';
    expect(selectsFor(db.from, 'teams')).toEqual([ROSTER, ROSTER]);
    expect(queriedTables(db.from)).toEqual([
      'events',
      'tournaments',
      'registrations',
      'teams',
      'teams',
      'persons',
      'clubs',
      'event_referees',
      'event_instructors',
    ]);
  });

  it('fails a failed team read loudly, never as no member', async () => {
    quietFailedCalls();
    build({ teams: { data: null, error: { message: 'connection reset' } } });
    const run = list('teams-only');
    await expect(run).rejects.toBeInstanceOf(OwnWordsError);
    await expect(run).rejects.not.toBeInstanceOf(HttpException);
  });
});
