import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  mockPublishTournament,
  mockUnpublishTournament,
  resetHarness,
  service,
  TOURNAMENT_1,
  TOURNAMENT_9,
} from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import {
  TOURNAMENT_NOW_SELECT,
  TOURNAMENT_STATUS_RULE,
  tournamentStatusAction,
} from './tournament-status-action';

/**
 * `set_tournament_status` in the draft engine (slice S5; rulings 1049, 1050, 1058, 1059.7). Marie
 * tells Claude "publish the Longsword Open": the draft holds one action, of its own type, which
 * only Claude makes. Apply writes through the Tournament's own Publish, and only while the
 * Tournament is as she was shown.
 */

const SABRE = 'c0000000-0000-4000-8000-000000000002';

/** The Lyon Open's Longsword Open as a read finds it. */
const longsword = (over: SupabaseRow = {}): SupabaseRow => ({
  id: TOURNAMENT_1,
  event_id: EVENT,
  name: 'Longsword Open',
  status: 'draft',
  ...over,
});

/** Its publish, drafted while the Lyon Open was a draft. */
const PUBLISH = tournamentStatusAction(
  { id: TOURNAMENT_1, name: 'Longsword Open', status: 'draft' },
  'published',
  false,
);

/** The world, with the Tournaments as each read finds them: rows, or a queue of answers. */
const world = (drafts: SupabaseRow[], tournaments: TableSeed) =>
  seededWith({ tournaments }, drafts);

/** The Lyon Open's two Tournaments, and another Event's. */
const TOURNAMENTS: TableSeed = {
  rows: [
    longsword(),
    longsword({ id: SABRE, name: 'Sabre Open' }),
    longsword({ id: TOURNAMENT_9, event_id: 'event-2', name: 'Elsewhere' }),
  ],
};

/** Two reads in turn: before the claim, then at the write. */
const reads = (first: SupabaseRow | null, second: SupabaseRow | null): TableSeed => [
  { data: first, error: null },
  { data: second, error: null },
];

beforeEach(() => {
  resetHarness();
  mockPublishTournament.mockResolvedValue({ id: TOURNAMENT_1, status: 'published' });
  mockUnpublishTournament.mockResolvedValue({ id: TOURNAMENT_1, status: 'draft' });
});

describe('the save of a Tournament status draft', () => {
  it('saves a draft from Claude, ready, on its Tournament, and words it by what it stored', async () => {
    const db = world([], TOURNAMENTS);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [PUBLISH], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'tournament_status',
      tournament_id: TOURNAMENT_1,
      proposed_actions_json: [
        {
          kind: 'set_tournament_status',
          tournamentId: TOURNAMENT_1,
          name: 'Longsword Open',
          status: 'published',
          before: 'draft',
          eventPublic: false,
        },
      ],
    });
    expect(draft.readable).toEqual([
      {
        kind: 'set_tournament_status',
        tournament: 'Longsword Open',
        status: 'published',
        eventPublic: false,
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    [
      'a publish of a running Tournament',
      { ...PUBLISH, before: 'running' },
      TOURNAMENT_STATUS_RULE,
    ],
    ['a publish of a published one', { ...PUBLISH, before: 'published' }, TOURNAMENT_STATUS_RULE],
    ['a start', { ...PUBLISH, status: 'running' }, 'publishes the Tournament or puts it back'],
    ['no name it had', { ...PUBLISH, name: '' }, 'must hold the name the Tournament had'],
    ['no word of its Event', { ...PUBLISH, eventPublic: undefined }, 'whether its Event was'],
  ])('saves a draft of %s as failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action, { tournaments: TOURNAMENTS });
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

describe('the Apply of a Tournament status draft', () => {
  it.each([
    ['publishes it through its own Publish', PUBLISH, mockPublishTournament],
    [
      'puts it back to draft through its own Unpublish',
      tournamentStatusAction(longsword({ status: 'published' }) as never, 'draft', true),
      mockUnpublishTournament,
    ],
  ])('%s, once the Tournament is read twice', async (_case, action, owner) => {
    const before = action['before'] as string;
    const db = world([draftRow('tournament_status', [action])], {
      rows: [longsword({ status: before })],
    });

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(owner).toHaveBeenCalledTimes(1);
    expect(owner).toHaveBeenCalledWith(TOURNAMENT_1, 'user-1');
    // Before the claim and again at the write: this Event's Tournament only, by its id.
    expect(selectsFor(db.from, 'tournaments')).toEqual([
      TOURNAMENT_NOW_SELECT,
      TOURNAMENT_NOW_SELECT,
    ]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
      ['id', TOURNAMENT_1],
      ['event_id', EVENT],
    ]);
  });

  it.each([
    ['renamed since it was shown', longsword({ name: 'Longsword Open Feder' })],
    ['gone, or another Event’s', null],
    ['published in between', longsword({ status: 'published' })],
  ])('refuses before the claim a Tournament %s: the draft stays open', async (_case, now) => {
    const db = world([draftRow('tournament_status', [PUBLISH])], reads(now, now));

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(db.writes).toEqual([]);
    expect(mockPublishTournament).not.toHaveBeenCalled();
  });

  it('refuses before the claim a Tournament that started since, in the owner’s words', async () => {
    const running = longsword({ status: 'running' });
    const db = world([draftRow('tournament_status', [PUBLISH])], reads(running, running));

    const refused = await service()
      .applyDraft(EVENT, 'draft-1', 'user-1')
      .catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ConflictException);
    expect((refused as ConflictException).getResponse()).toEqual({
      code: 'tournament_status_changed',
      message: 'This Tournament is running now: it cannot be published from here.',
      status: 'running',
      to: 'published',
    });
    expect(db.writes).toEqual([]);
  });

  it('refuses at the write a Tournament that started after the first check: the draft closes', async () => {
    const db = world(
      [draftRow('tournament_status', [PUBLISH])],
      reads(longsword(), longsword({ status: 'running' })),
    );

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockPublishTournament).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });

  it('says the owner’s 404 in Apply’s words, with no id', async () => {
    mockPublishTournament.mockRejectedValue(
      new NotFoundException(`Tournament ${TOURNAMENT_1} not found`),
    );
    const db = world([draftRow('tournament_status', [PUBLISH])], { rows: [longsword()] });

    const refused = await service()
      .applyDraft(EVENT, 'draft-1', 'user-1')
      .catch((e: unknown) => e);
    expect(refused).toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expectNoRawIds((refused as { getResponse(): unknown }).getResponse());
    const failed = writesTo(db, DRAFTS).at(-1)?.row as { status: string; error: string };
    expect(failed.status).toBe('failed');
    expectNoRawIds(failed.error);
  });
});

/**
 * Review M4. Marie says "publish the Longsword Open and the Sabre Open": two drafts, one per
 * Tournament, and a yes to each. A new draft of one Tournament supersedes that Tournament's older
 * one only.
 */
describe("a Tournament status draft supersedes its own Tournament's older draft only", () => {
  const older = (id: string, tournamentId: string): SupabaseRow => ({
    id,
    event_id: EVENT,
    tournament_id: tournamentId,
    actor_user_id: 'user-1',
    source: 'mcp',
    draft_type: 'tournament_status',
    status: 'ready',
    applied_at: null,
  });

  it('rejects the older draft of the Longsword Open, and leaves the Sabre Open’s ready', async () => {
    const db = world(
      [older('old-longsword', TOURNAMENT_1), older('old-sabre', SABRE)],
      TOURNAMENTS,
    );

    await service().createDraftFromAction(EVENT, 'user-1', [PUBLISH], { source: 'mcp' });

    const [, supersede] = writesTo(db, DRAFTS);
    expect(supersede?.op).toBe('update');
    expect(supersede?.filters).toContainEqual({
      method: 'eq',
      args: ['tournament_id', TOURNAMENT_1],
    });
    const audits = writesTo(db, 'audit_log').map((a) => a.row as Record<string, unknown>);
    expect(audits.slice(1).map((audit) => audit['entity_id'])).toEqual(['old-longsword']);
  });

  it('rejects nothing when the only older draft is another Tournament’s', async () => {
    const db = world([older('old-sabre', SABRE)], TOURNAMENTS);

    await service().createDraftFromAction(EVENT, 'user-1', [PUBLISH], { source: 'mcp' });

    const audits = writesTo(db, 'audit_log').map((a) => a.row as Record<string, unknown>);
    expect(audits.map((audit) => audit['action'])).toEqual(['event.ai_assistant_draft_created']);
  });
});
