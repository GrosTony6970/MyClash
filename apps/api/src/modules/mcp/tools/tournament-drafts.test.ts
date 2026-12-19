import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import {
  TOURNAMENT_NOW_SELECT,
  TOURNAMENT_STATUS_RULE,
} from '../../organizer-ai-assistant/tournament-status-action';
import { draftTournamentStatus, type DraftTournamentStatusArgs } from './tournament-drafts';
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
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_tournament_status` (slice S5; rulings 1049, 1050, 1058, 1059.7). Marie tells Claude
 * "publish the Longsword Open": until then it is a hidden draft, and nobody can register. The tool
 * saves ONE draft from the Tournament's status now and answers it in words with a confirmation.
 * Only draft → published and published → draft: starting, completing and archiving stay in
 * MyClash.
 */

const PUBLISH_WORDS = [
  {
    kind: 'set_tournament_status',
    tournament: 'Longsword Open',
    status: 'published',
    eventPublic: true,
  },
];

function run(status: DraftTournamentStatusArgs['status'], tournament = 'longsword-open') {
  const h = harness();
  return {
    h,
    result: draftTournamentStatus({ event: 'fal-2026', tournament, status }, caller, h.deps),
  };
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0];

beforeEach(() => {
  resetWorld();
  world.tournamentStatus = 'draft';
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'tournament_status', readable: PUBLISH_WORDS }),
  );
});

describe('draft_tournament_status saves one draft', () => {
  it('publishes a draft Tournament, which an admin finds, with its confirmation', async () => {
    const { h, result } = run('published');
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'set_tournament_status',
          tournamentId: TOURNAMENT,
          name: 'Longsword Open',
          status: 'published',
          before: 'draft',
          eventPublic: true,
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: PUBLISH_WORDS, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ draftId: DRAFT, eventId: EVENT, updatedAt: SHOWN });
    // The Tournament as it is now, this Event's only, by its id; the Event's visibility.
    expect(selectsFor(h.supabase.from, 'tournaments')).toContain(TOURNAMENT_NOW_SELECT);
    expect(filtersFor(h.supabase.from, 'tournaments', 'eq')).toEqual(
      expect.arrayContaining([
        ['id', TOURNAMENT],
        ['event_id', EVENT],
      ]),
    );
    expect(selectsFor(h.supabase.from, 'events')).toContain('status, event_kind');
    expect(filtersFor(h.supabase.from, 'events', 'eq')).toContainEqual(['id', EVENT]);
  });

  it.each([
    ['a draft Event', { eventStatus: 'draft' }],
    ['a test Event', { eventKind: 'test' }],
  ])('says on %s that the Tournament shows once the Event is published', async (_, over) => {
    Object.assign(world, over);
    await run('published').result;
    expect(savedAction()).toMatchObject({ status: 'published', eventPublic: false });
  });

  it('puts a published Tournament back to draft', async () => {
    world.tournamentStatus = 'published';
    await run('draft').result;
    expect(savedAction()).toMatchObject({ status: 'draft', before: 'published' });
  });
});

describe('draft_tournament_status refuses', () => {
  it.each(['running', 'completed', 'archived'] as const)(
    'a %s asked of Claude, before reading the Tournament',
    async (status) => {
      const { h, result } = run(status);
      expect(await result).toEqual({
        refusal:
          'Claude only publishes a Tournament or puts it back to draft. Starting, completing or ' +
          'archiving a Tournament: do that in MyClash.',
      });
      expect(queriedTables(h.supabase.from)).not.toContain('tournaments');
      expect(createDraftFromAction).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['published', 'running'],
    ['draft', 'running'],
    ['draft', 'completed'],
    ['published', 'archived'],
  ] as const)('%s of a Tournament that is %s: the rule, done in MyClash', async (asked, now) => {
    world.tournamentStatus = now;
    expect(await run(asked).result).toEqual({ refusal: `${TOURNAMENT_STATUS_RULE}.` });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each([
    ['published', 'published'],
    ['draft', 'draft'],
  ] as const)('%s of a Tournament already %s', async (asked, now) => {
    world.tournamentStatus = now;
    expect(await run(asked).result).toEqual({ refusal: `Longsword Open is already ${asked}.` });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a Tournament of another Event, as unknown', async () => {
    expect(await run('published', 'sabre-open').result).toEqual({
      refusal: 'No Tournament "sabre-open" at FAL 2026 that you can see.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a person below admin, before the Tournament is read', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    const { h, result } = run('published');
    expect(await result).toEqual({
      refusal: "Only the organisation's admins can make drafts at FAL 2026.",
    });
    expect(queriedTables(h.supabase.from)).not.toContain('tournaments');
  });

  it('an Event that is over', async () => {
    world.eventStatus = 'completed';
    expect(await run('published').result).toEqual({
      refusal: 'FAL 2026 is over: nothing there can change now.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('while MyClash is read-only, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run('published');
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });
});
