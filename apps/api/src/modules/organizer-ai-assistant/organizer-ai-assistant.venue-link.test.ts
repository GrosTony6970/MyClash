import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  LICE_1,
  mockEnsureEventVenueLinked,
  mockSupabaseFrom,
  resetHarness,
  service,
} from './organizer-ai-assistant.harness';
import { CLUB_VENUE_SELECT, linkVenueAction } from './venue-link-action';

/**
 * `link_venue` in the draft engine (slice S4; rulings 1049, 1050, 1057 choice 1; review M3, m3).
 * Marie tells Claude "use our venue Gymnase Jean Moulin for the Lyon Open". The draft stores the
 * pistes its link copies, Gym 1 and Gym 2. Apply links it through the venues' owner, which adds
 * and never removes, only when the venue and its copies are as shown and no copy's name clashes.
 */

const EVENT = 'event-1';
const DRAFTS = 'organizer_ai_assistant_drafts';
const VENUE = 'f0000000-0000-4000-8000-000000000001';

const GYM = { id: VENUE, name: 'Gymnase Jean Moulin', hosts_tournament: true };
const LINK = linkVenueAction(GYM, { copies: ['Gym 1', 'Gym 2'], clashes: [] });

const draftRow = (actions: unknown[]): SupabaseRow => ({
  id: 'draft-1',
  event_id: EVENT,
  draft_type: 'venue_link',
  status: 'ready',
  applied_at: null,
  source: 'mcp',
  proposed_actions_json: actions,
  updated_at: '2026-12-19T09:00:00.000Z',
  events: { organization_id: 'org-1' },
});

/** The club's venues, the Gymnase's catalogue and the Event's pistes, as one check reads them. */
interface Check {
  venues: SupabaseRow[];
  catalogue: SupabaseRow[];
  pistes: SupabaseRow[];
}

const AS_SHOWN: Check = {
  venues: [{ ...GYM, organization_id: 'org-1' }],
  catalogue: [
    { venue_id: VENUE, name: 'Gym 2', sort_order: 1 },
    { venue_id: VENUE, name: 'Gym 1', sort_order: 0 },
  ],
  pistes: [{ id: LICE_1, event_id: EVENT, venue_id: null, name: 'Piste 1', sort_order: 0 }],
};

/**
 * The tables. Each check of Apply reads the venue first: that read moves to the next of `checks`
 * (the last one again once they run out), and the catalogue and the pistes answer from it.
 */
function seeded(...checks: Check[]) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open' }] },
    [DRAFTS]: { rows: [draftRow([LINK])], returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
  });
  const states = (checks.length > 0 ? checks : [AS_SHOWN]).map((check) =>
    mockSupabase({
      venues: { rows: check.venues },
      venue_lices: { rows: check.catalogue },
      lices: { rows: check.pistes },
    }),
  );
  let check = -1;
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'venues') check += 1;
    if (!['venues', 'venue_lices', 'lices'].includes(table)) return db.from(table);
    return states[Math.min(Math.max(check, 0), states.length - 1)]!.from(table);
  });
  return { ...db, states };
}

const apply = () => service().applyDraft(EVENT, 'draft-1', 'user-1');

beforeEach(() => {
  resetHarness();
  mockEnsureEventVenueLinked.mockResolvedValue(undefined);
});

describe('link_venue: the save', () => {
  it('saves a draft from Claude, ready, and words it by what it stored', async () => {
    const db = seeded();
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [LINK], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'venue_link',
      proposed_actions_json: [
        {
          kind: 'link_venue',
          venueId: VENUE,
          venue: 'Gymnase Jean Moulin',
          copies: ['Gym 1', 'Gym 2'],
        },
      ],
    });
    expect(draft.readable).toEqual([
      {
        kind: 'link_venue',
        venue: 'Gymnase Jean Moulin',
        copies: [{ name: 'Gym 1' }, { name: 'Gym 2' }],
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    ['no name it had', { ...LINK, venue: '' }, 'must hold the name the venue had'],
    ['no copy list', { ...LINK, copies: 'Gym 1' }, 'must hold the pistes it copies'],
    ['a venue named by no id', { ...LINK, venueId: 'Gymnase' }, 'venueId must be an id'],
  ])('saves a draft of %s as failed, never ready', async (_case, action, words) => {
    seeded();
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
      source: 'mcp',
    });
    expect(draft.status).toBe('failed');
    const errors = (draft.validationState as { errors: string[] }).errors;
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

describe('link_venue: Apply', () => {
  it("links it through the venues' owner, once the venue and its copies are read twice", async () => {
    const { states } = seeded();
    await apply();

    expect(mockEnsureEventVenueLinked).toHaveBeenCalledTimes(1);
    expect(mockEnsureEventVenueLinked).toHaveBeenCalledWith(EVENT, VENUE);
    const [read] = states;
    expect(selectsFor(read!.from, 'venues')).toEqual([CLUB_VENUE_SELECT, CLUB_VENUE_SELECT]);
    expect(filtersFor(read!.from, 'venues', 'eq')).toEqual([
      ['id', VENUE],
      ['organization_id', 'org-1'],
      ['id', VENUE],
      ['organization_id', 'org-1'],
    ]);
    expect(selectsFor(read!.from, 'venue_lices')).toEqual(Array(2).fill('name, sort_order'));
    expect(filtersFor(read!.from, 'venue_lices', 'eq')).toEqual(Array(2).fill(['venue_id', VENUE]));
  });

  it.each([
    [
      'renamed since it was shown',
      { ...AS_SHOWN, venues: [{ ...AS_SHOWN.venues[0], name: 'Gymnase' }] },
    ],
    [
      'another club’s',
      { ...AS_SHOWN, venues: [{ ...AS_SHOWN.venues[0], organization_id: 'org-2' }] },
    ],
    [
      'with a piste more in its catalogue',
      {
        ...AS_SHOWN,
        catalogue: [...AS_SHOWN.catalogue, { venue_id: VENUE, name: 'Gym 3', sort_order: 2 }],
      },
    ],
    [
      'whose pistes the Event has since',
      {
        ...AS_SHOWN,
        pistes: [
          ...AS_SHOWN.pistes,
          { id: 'p2', event_id: EVENT, venue_id: VENUE, name: 'Gym 1', sort_order: 1 },
        ],
      },
    ],
    [
      'with a copy named as a piste of the Event since',
      {
        ...AS_SHOWN,
        pistes: [
          ...AS_SHOWN.pistes,
          { id: 'p2', event_id: EVENT, venue_id: null, name: ' GYM 2 ', sort_order: 1 },
        ],
      },
    ],
  ])('refuses before the claim a venue %s: the draft stays open', async (_case, now) => {
    const db = seeded(now);

    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(db.writes).toEqual([]);
    expect(mockEnsureEventVenueLinked).not.toHaveBeenCalled();
  });

  it('refuses at the write a catalogue changed after the first check: the draft closes', async () => {
    const db = seeded(AS_SHOWN, { ...AS_SHOWN, catalogue: [] });

    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockEnsureEventVenueLinked).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });

  // The owner's 404 names the venue by its id; the page would show it.
  it('says a venue the owner no longer finds in Apply’s words, with no id', async () => {
    const db = seeded();
    mockEnsureEventVenueLinked.mockRejectedValue(new NotFoundException(`Venue ${VENUE} not found`));

    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    const failed = writesTo(db, DRAFTS).at(-1)?.row as { status: string; error: string };
    expect(failed.status).toBe('failed');
    expectNoRawIds(failed.error);
  });
});
