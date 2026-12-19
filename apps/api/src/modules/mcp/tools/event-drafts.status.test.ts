import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { EVENT_NOW_SELECT, EVENT_STATUS_RULE } from '../../organizer-ai-assistant/event-actions';
import { draftEventStatus, type DraftEventStatusArgs } from './event-drafts';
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
 * `draft_event_status` (slice S3; rulings 1049, 1050; review B1). Marie tells Claude "publish FAL
 * 2026". The tool saves ONE draft from the Event's status now, saying whether the publish
 * announces it, and answers it in words with a confirmation. Only draft → published and published
 * → draft: starting, completing and archiving stay in MyClash.
 */

const PUBLISH_WORDS = [{ kind: 'set_event_status', status: 'published', announces: true }];

function run(status: DraftEventStatusArgs['status'], event = 'fal-2026') {
  const h = harness();
  return { h, result: draftEventStatus({ event, status }, caller, h.deps) };
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0];

beforeEach(() => {
  resetWorld();
  world.eventStatus = 'draft';
  world.eventKind = 'standard';
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'event_status', readable: PUBLISH_WORDS }),
  );
});

describe('draft_event_status saves one draft', () => {
  it("publishes a standard Event's first time, which announces it, with its confirmation", async () => {
    const { h, result } = run('published');
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [{ kind: 'set_event_status', status: 'published', before: 'draft', announces: true }],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: PUBLISH_WORDS, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ draftId: DRAFT, eventId: EVENT, updatedAt: SHOWN });
    expect(selectsFor(h.supabase.from, 'events')).toContain(EVENT_NOW_SELECT);
    expect(filtersFor(h.supabase.from, 'events', 'eq')).toContainEqual(['id', EVENT]);
  });

  it.each([
    ['a test Event', { eventKind: 'test' }],
    ['a club Event', { eventKind: 'club' }],
    ['an Event published once already', { firstPublishedAt: '2026-01-10T10:00:00.000Z' }],
  ])('publishes %s, which tells nobody', async (_, over) => {
    Object.assign(world, over);
    await run('published').result;
    expect(savedAction()).toEqual({
      kind: 'set_event_status',
      status: 'published',
      before: 'draft',
      announces: false,
    });
  });

  it('puts a published Event back to draft', async () => {
    world.eventStatus = 'published';
    await run('draft').result;
    expect(savedAction()).toEqual({
      kind: 'set_event_status',
      status: 'draft',
      before: 'published',
    });
  });
});

describe('draft_event_status refuses', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run('published');
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('an Event it cannot find', async () => {
    const { result } = run('published', 'nope');
    expect(await result).toEqual({ refusal: 'No Event "nope" that you can see.' });
  });

  it('a caller who is not an org admin', async () => {
    // A member who reads the draft Event, but no admin: the gate's bar is admin.
    assertOrgRole.mockImplementation(async (_org: string, _user: string, role: string) => {
      if (role === 'admin') throw forbidden();
      return 'read_only';
    });
    const { result } = run('published');
    expect(await result).toEqual({
      refusal: "Only the organisation's admins can make drafts at FAL 2026.",
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each(['running', 'completed', 'archived'] as const)(
    'to make the Event %s: that is done in MyClash',
    async (status) => {
      const { result } = run(status);
      expect(await result).toEqual({
        refusal:
          'Claude only publishes an Event or puts it back to draft. Starting, completing or ' +
          'archiving an Event: do that in MyClash.',
      });
      expect(createDraftFromAction).not.toHaveBeenCalled();
    },
  );

  it.each(['completed', 'archived'])('anything at an Event that is %s', async (status) => {
    world.eventStatus = status;
    const { result } = run('draft');
    expect(await result).toEqual({ refusal: 'FAL 2026 is over: nothing there can change now.' });
  });

  it('a running Event back to draft: the status rule', async () => {
    world.eventStatus = 'running';
    const { result } = run('draft');
    expect(await result).toEqual({ refusal: `${EVENT_STATUS_RULE}.` });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a status the Event already has', async () => {
    world.eventStatus = 'published';
    const { result } = run('published');
    expect(await result).toEqual({ refusal: 'FAL 2026 is already published.' });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
