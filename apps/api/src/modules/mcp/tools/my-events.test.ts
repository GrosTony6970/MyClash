import { describe, expect, it, vi } from 'vitest';
import type { MyEvent, OrganisedEvent } from '../../me/me-events.service';
import { myEvents } from './my-events';
import { expectNoRawIds } from './no-raw-ids.test-helper';

const U = (n: number) => `0000000${n}-aaaa-4bbb-8ccc-00000000000${n}`;

// A service row with an id in every place the real one carries one.
const entry = {
  event: {
    id: U(1),
    slug: 'fal-2026',
    name: 'FAL 2026',
    startDate: '2026-03-14',
    endDate: '2026-03-15',
    status: 'published',
    timezone: 'Europe/Paris',
    kind: 'tournament',
    photoMode: null,
  },
  roles: {
    isCompetitor: true,
    isReferee: true,
    isWorkshopParticipant: false,
    isInstructor: true,
  },
  tournaments: [
    {
      id: U(2),
      slug: 'longsword',
      name: 'Longsword',
      weapon: 'longsword',
      registered: true,
      registrationId: U(3),
      poolName: 'Pool 2',
      swissRoundsCompleted: null,
      swissRoundCount: null,
      seed: 4,
      bibNumber: 12,
      team: null,
    },
    // A team Tournament she plays as a member of (slice 1c-2b): her entry has no Registration.
    {
      id: U(8),
      slug: 'team-melee',
      name: 'Team Melee',
      weapon: 'longsword',
      registered: true,
      registrationId: null,
      poolName: null,
      swissRoundsCompleted: null,
      swissRoundCount: null,
      seed: null,
      bibNumber: null,
      team: { id: U(9), name: 'Lyon Blades', position: 2 },
    },
  ],
  refereeOf: [
    {
      id: U(4),
      tournamentName: 'Longsword',
      poolName: 'Pool 1',
      role: 'custom-0a1b2c3d-x9z',
      skillName: 'Director',
      skillColor: '#fff',
      liceName: 'Lice A',
      venueName: 'Hall',
      matchKind: 'pool',
      roundOfCount: null,
      swissRound: null,
      bracketSlotId: U(5),
      startsAt: '2026-03-14T09:00:00Z',
      endsAt: null,
    },
  ],
  workshopsTeaching: [
    {
      workshopId: U(6),
      sessionId: U(7),
      workshopSlug: 'grappling',
      workshopName: 'Grappling',
      sessionStart: '2026-03-14T14:00:00Z',
      sessionEnd: '2026-03-14T15:00:00Z',
      location: 'Room 3',
      sessionCancelled: false,
    },
  ],
  counts: { matches: 3, refereeSlots: 1, workshops: 1 },
} as unknown as MyEvent;

describe('my_events', () => {
  it('maps each Event to names and slugs, with no id', async () => {
    const listMyEvents = vi.fn().mockResolvedValue([entry]);
    const listOrganisedEvents = vi.fn().mockResolvedValue([]);
    const result = await myEvents({ userId: 'user-1', email: 'a@b.c', clientId: 'c' }, {
      meEvents: { listMyEvents, listOrganisedEvents },
    } as never);

    expect(listMyEvents).toHaveBeenCalledWith({ userId: 'user-1', staff: null });
    expect(listOrganisedEvents).toHaveBeenCalledWith('user-1');
    expect(result).toEqual({
      events: [
        {
          name: 'FAL 2026',
          slug: 'fal-2026',
          startDate: '2026-03-14',
          endDate: '2026-03-15',
          status: 'published',
          kind: 'tournament',
          roles: ['fighter', 'referee', 'instructor'],
          tournaments: [
            {
              name: 'Longsword',
              slug: 'longsword',
              weapon: 'longsword',
              registered: true,
              poolName: 'Pool 2',
              team: null,
            },
            {
              name: 'Team Melee',
              slug: 'team-melee',
              weapon: 'longsword',
              registered: true,
              poolName: null,
              // Her team by name and seat, never its id.
              team: { name: 'Lyon Blades', position: 2 },
            },
          ],
          refereeOf: [
            {
              tournamentName: 'Longsword',
              poolName: 'Pool 1',
              role: 'Director',
              liceName: 'Lice A',
            },
          ],
          teaching: [
            {
              workshopName: 'Grappling',
              start: '2026-03-14T14:00:00Z',
              end: '2026-03-14T15:00:00Z',
              location: 'Room 3',
              cancelled: false,
            },
          ],
        },
      ],
    });
    expectNoRawIds(result);
  });
});

/** An Event of her club, as `listOrganisedEvents` gives it, with a Tournament id slipped in. */
const organised = (
  id: string,
  slug: string,
  status: string,
  startDate: string,
  kind = 'tournament',
) =>
  ({
    event: { ...entry.event, id, slug, name: slug, status, startDate, kind },
    tournaments: [{ id: U(9), slug: 'sabre', name: 'Sabre', weapon: 'sabre' }],
  }) as unknown as OrganisedEvent;

async function merged(mine: MyEvent[], theirs: OrganisedEvent[]) {
  return myEvents({ userId: 'user-1', email: 'a@b.c', clientId: 'c' }, {
    meEvents: {
      listMyEvents: vi.fn().mockResolvedValue(mine),
      listOrganisedEvents: vi.fn().mockResolvedValue(theirs),
    },
  } as never);
}

describe('my_events — the Events she organises (ruling 1044)', () => {
  it('lists an Event she only organises as "organiser", with every Tournament, none hers', async () => {
    const result = await merged(
      [],
      [organised(U(5), 'paris-open', 'published', '2027-03-01', 'test')],
    );
    expect(result.events).toEqual([
      {
        name: 'paris-open',
        slug: 'paris-open',
        startDate: '2027-03-01',
        endDate: '2026-03-15',
        status: 'published',
        kind: 'test',
        roles: ['organiser'],
        tournaments: [
          {
            name: 'Sabre',
            slug: 'sabre',
            weapon: 'sabre',
            registered: false,
            poolName: null,
            team: null,
          },
        ],
        refereeOf: [],
        teaching: [],
      },
    ]);
    expectNoRawIds(result);
  });

  it('lists an Event she organises and fights at once, with every role', async () => {
    const result = await merged([entry], [organised(U(1), 'fal-2026', 'published', '2026-03-14')]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]!.roles).toEqual(['fighter', 'referee', 'instructor', 'organiser']);
    // Her personal entry stands: her own Tournaments, her Pool.
    expect(result.events[0]!.tournaments.map((t) => t.slug)).toEqual(['longsword', 'team-melee']);
    expectNoRawIds(result);
  });

  it('lists the live Events first, then the newest start, across both lists', async () => {
    const result = await merged(
      [entry],
      [
        organised(U(2), 'done-new', 'completed', '2027-09-01'),
        organised(U(3), 'live-new', 'running', '2027-05-01'),
      ],
    );
    expect(result.events.map((e) => e.slug)).toEqual(['live-new', 'fal-2026', 'done-new']);
  });
});
