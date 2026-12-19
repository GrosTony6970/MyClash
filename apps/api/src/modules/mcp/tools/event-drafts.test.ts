import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { END_BEFORE_START } from '../../events/date-window';
import { EVENT_NOW_SELECT } from '../../organizer-ai-assistant/event-actions';
import { draftEventSettings, type DraftEventSettingsArgs } from './event-drafts';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  DRAFT,
  EVENT,
  forbidden,
  harness,
  resetWorld,
  savedDraft,
  sealedIn,
  SHOWN,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_event_settings` (slice S3; rulings 1049, 1050). Marie tells Claude "move FAL 2026 a week
 * later, to Villeurbanne". The tool saves ONE draft of the settings that change, each with its
 * value now, and answers it in words with a confirmation; nothing in the Event changes before her
 * "yes". FAL 2026 is 14-15 March 2026, in Lyon (FR), Europe/Paris, photos off.
 */

const READABLE = [
  {
    kind: 'update_event',
    changes: [
      { field: 'startDate', before: '2026-03-14', after: '2026-03-21' },
      { field: 'endDate', before: '2026-03-15', after: '2026-03-22' },
    ],
    recomputesLeagues: false,
  },
];

function run(over: Partial<DraftEventSettingsArgs> = {}) {
  const h = harness();
  const args = { event: 'fal-2026', ...over };
  return { h, result: draftEventSettings(args, caller, h.deps) };
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0];

beforeEach(() => {
  resetWorld();
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'event_settings', readable: READABLE }),
  );
});

describe('draft_event_settings saves one draft', () => {
  it('of the settings that change, each with its value now, and answers it with its confirmation', async () => {
    const { h, result } = run({ startDate: '2026-03-21', endDate: '2026-03-22', city: 'Lyon' });
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledTimes(1);
    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'update_event',
          changes: { startDate: '2026-03-21', endDate: '2026-03-22' },
          before: { startDate: '2026-03-14', endDate: '2026-03-15' },
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: READABLE, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ draftId: DRAFT, eventId: EVENT, updatedAt: SHOWN });
    // The Event's settings now, read by its id with the engine's own select.
    expect(selectsFor(h.supabase.from, 'events')).toContain(EVENT_NOW_SELECT);
    expect(filtersFor(h.supabase.from, 'events', 'eq')).toContainEqual(['id', EVENT]);
  });

  it('clears a city, makes a club Event, and stores a time zone in its one spelling', async () => {
    world.eventKind = 'standard';
    await run({ city: null, kind: 'club', timezone: 'europe/london', photoMode: 'live' }).result;
    expect(savedAction()).toEqual({
      kind: 'update_event',
      changes: { city: null, timezone: 'Europe/London', eventKind: 'club', photoMode: 'live' },
      before: { city: 'Lyon', timezone: 'Europe/Paris', eventKind: 'standard', photoMode: 'off' },
    });
  });
});

describe('draft_event_settings refuses', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run({ city: 'Paris' });
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('an Event it cannot find', async () => {
    const { result } = run({ event: 'nope', city: 'Paris' });
    expect(await result).toEqual({ refusal: 'No Event "nope" that you can see.' });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a caller who is not an org admin', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    const { result } = run({ city: 'Paris' });
    expect(await result).toEqual({
      refusal: "Only the organisation's admins can make drafts at FAL 2026.",
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each(['completed', 'archived'])('an Event that is %s', async (status) => {
    world.eventStatus = status;
    const { result } = run({ city: 'Paris' });
    expect(await result).toEqual({ refusal: 'FAL 2026 is over: nothing there can change now.' });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a change to what the Event already has', async () => {
    const { result } = run({ city: 'Lyon', country: 'FR' });
    expect(await result).toEqual({
      refusal: 'FAL 2026 already has these settings: nothing to change.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it("a value the Event edit's own schema refuses", async () => {
    const { result } = run({ timezone: 'Mars/Olympus' });
    expect(await result).toEqual({
      refusal: 'MyClash cannot change these settings: timezone: Not an IANA time zone.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a last day before the first day the Event keeps', async () => {
    const { result } = run({ endDate: '2026-03-13' });
    expect(await result).toEqual({
      refusal: `MyClash cannot change these settings: ${END_BEFORE_START}.`,
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a last day before the first day it moves, said once', async () => {
    const { result } = run({ startDate: '2026-03-22', endDate: '2026-03-21' });
    expect(await result).toEqual({
      refusal: `MyClash cannot change these settings: ${END_BEFORE_START}.`,
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
