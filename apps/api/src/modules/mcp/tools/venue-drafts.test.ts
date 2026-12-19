import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { CLUB_VENUE_SELECT } from '../../organizer-ai-assistant/venue-link-action';
import {
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  harness,
  id,
  ORG,
  OTHER_EVENT,
  resetWorld,
  savedDraft,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftVenueLink } from './venue-drafts';

/**
 * `draft_venue_link` (slice S4; rulings 1049, 1050, 1057 choice 1; review M3, m3, m4). Marie tells
 * Claude "use our venue Gymnase Jean Moulin for FAL 2026". The tool finds the venue among her
 * club's and saves ONE draft that holds the pistes its link copies. FAL 2026 has Piste 2, Piste 3
 * and Arène; Salle Lyon has the Gymnase (a Tournament venue with Gym 1 and Gym 2), the Dojo (no
 * Tournament) and the Gymnase Nord.
 */

const GYM = id(80);
const DOJO = id(81);
const NORD = id(82);

const READABLE = [
  {
    kind: 'link_venue',
    venue: 'Gymnase Jean Moulin',
    copies: [{ name: 'Gym 1' }, { name: 'Gym 2' }],
  },
];

function run(venue: string) {
  const h = harness();
  return { h, result: draftVenueLink({ event: 'fal-2026', venue }, caller, h.deps) };
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0];

beforeEach(() => {
  resetWorld();
  world.venues = [
    { id: GYM, organization_id: ORG, name: 'Gymnase Jean Moulin', hosts_tournament: true },
    { id: DOJO, organization_id: ORG, name: 'Dojo', hosts_tournament: false },
    { id: NORD, organization_id: ORG, name: 'Gymnase Nord', hosts_tournament: true },
    { id: id(83), organization_id: id(9), name: 'Gymnase Jean Moulin', hosts_tournament: true },
  ];
  world.venueLices = [
    { venue_id: GYM, name: 'Gym 2', sort_order: 1 },
    { venue_id: GYM, name: 'Gym 1', sort_order: 0 },
    { venue_id: DOJO, name: 'Tatami', sort_order: 0 },
    { venue_id: NORD, name: 'Piste 2', sort_order: 0 },
  ];
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'venue_link', readable: READABLE }),
  );
});

describe('draft_venue_link saves one draft', () => {
  it("of the club's venue found by its name, with the pistes it copies in order", async () => {
    const { h, result } = run('gymnase jean moulin');
    const answer = await result;

    expect(savedAction()).toEqual({
      kind: 'link_venue',
      venueId: GYM,
      venue: 'Gymnase Jean Moulin',
      copies: ['Gym 1', 'Gym 2'],
    });
    expect(answer).toEqual({ draft: READABLE, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(selectsFor(h.supabase.from, 'venues')).toEqual([CLUB_VENUE_SELECT]);
    expect(filtersFor(h.supabase.from, 'venues', 'eq')).toEqual([['organization_id', ORG]]);
    expect(filtersFor(h.supabase.from, 'venues', 'order')).toEqual([['name', { ascending: true }]]);
    expect(filtersFor(h.supabase.from, 'venue_lices', 'eq')).toEqual([['venue_id', GYM]]);
    expect(filtersFor(h.supabase.from, 'lices', 'eq')).toEqual([
      ['event_id', EVENT],
      ['venue_id', GYM],
      ['event_id', EVENT],
    ]);
  });

  it('of a venue that copies no piste: it hosts no Tournament', async () => {
    await run('Dojo').result;
    expect(savedAction()).toMatchObject({ venueId: DOJO, copies: [] });
  });

  // Review m4: linked once, its pistes since deleted, the link copies them again.
  it('of a venue linked already, with pistes left to copy', async () => {
    world.eventVenues = [{ id: id(90), event_id: EVENT, venue_id: GYM }];
    await run('Gymnase Jean Moulin').result;
    expect(savedAction()).toMatchObject({ copies: ['Gym 1', 'Gym 2'] });
  });
});

describe('draft_venue_link refuses', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run('Dojo');
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it("a venue the club does not have, listing the club's", async () => {
    const { h, result } = run('Halle Tony Garnier');
    expect(await result).toEqual({
      refusal:
        'No venue named "Halle Tony Garnier" in Salle Lyon. Its venues: Dojo, Gymnase Jean Moulin, ' +
        'Gymnase Nord.',
    });
    expect(selectsFor(h.supabase.from, 'organizations')).toEqual(['name']);
    expect(filtersFor(h.supabase.from, 'organizations', 'eq')).toEqual([['id', ORG]]);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a name shaped like an id, without echoing it', async () => {
    const answer = await run(OTHER_EVENT).result;
    expect(answer).toEqual({
      refusal:
        'No venue of that name in Salle Lyon. Its venues: Dojo, Gymnase Jean Moulin, Gymnase Nord.',
    });
    expectNoRawIds(answer);
  });

  it('a part of two names, asking which one', async () => {
    expect(await run('Gymnase').result).toEqual({
      refusal: 'Several venues are named "Gymnase": Gymnase Jean Moulin, Gymnase Nord. Which one?',
    });
  });

  it('a venue linked already, with nothing left to copy (review m4)', async () => {
    world.eventVenues = [{ id: id(90), event_id: EVENT, venue_id: DOJO }];
    const { h, result } = run('Dojo');
    expect(await result).toEqual({
      refusal: 'FAL 2026 already uses Dojo, and it has no piste to copy.',
    });
    expect(selectsFor(h.supabase.from, 'event_venues')).toEqual(['id']);
    expect(filtersFor(h.supabase.from, 'event_venues', 'eq')).toEqual([
      ['event_id', EVENT],
      ['venue_id', DOJO],
    ]);
    expect(filtersFor(h.supabase.from, 'event_venues', 'limit')).toEqual([[1]]);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('copies named as a piste of the Event, naming them (review M3)', async () => {
    expect(await run('Gymnase Nord').result).toEqual({
      refusal:
        'Gymnase Nord would copy pistes whose names FAL 2026 or the venue has already: Piste 2. ' +
        'Rename Piste 2 first, then ask again.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  // Review n1: a name that holds an id is never shown, and the words never say "none".
  it('copies whose clashing names all hold an id, never naming them', async () => {
    const odd = `Piste ${id(9)}`;
    world.lices = [...world.lices, { id: id(45), event_id: EVENT, name: odd }];
    world.venueLices = [{ venue_id: NORD, name: odd, sort_order: 0 }];
    const answer = await run('Gymnase Nord').result;
    expect(answer).toEqual({
      refusal:
        'Gymnase Nord would copy pistes whose names FAL 2026 or the venue has already: some of ' +
        'its pistes. Rename them first, then ask again.',
    });
    expectNoRawIds(answer);
  });

  it('copies named as each other, case and accents ignored', async () => {
    world.venueLices = [...world.venueLices, { venue_id: GYM, name: 'GYM 1', sort_order: 2 }];
    const answer = (await run('Gymnase Jean Moulin').result) as { refusal: string };
    expect(answer.refusal).toContain('has already: GYM 1. Rename GYM 1 first');
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
