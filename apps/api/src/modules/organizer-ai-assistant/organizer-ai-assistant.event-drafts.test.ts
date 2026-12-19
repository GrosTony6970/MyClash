import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { END_BEFORE_START } from '../events/date-window';
import {
  EVENT_CHANGED,
  EVENT_CHANGED_IN_APPLY,
  EVENT_NOW_SELECT,
  EVENT_STATUS_RULE,
  ONE_EVENT_ACTION,
} from './event-actions';
import {
  MATCH_1,
  LICE_1,
  mockPublishEvent,
  mockSupabaseFrom,
  mockUnpublishEvent,
  mockUpdateEvent,
  PERSON_1,
  POOL_1,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';

/**
 * Claude's Event drafts in the draft engine (slice S3; rulings 1049, 1050; review M1-M3, B1).
 * Marie tells Claude "move the Lyon Open to the 20th": the draft holds one `update_event`, of the
 * type `event_settings`, which only Claude makes. Her "yes" applies it through the Event's own
 * writer, and only when the Event still holds what she was shown.
 */

const EVENT = 'event-1';
const DRAFTS = 'organizer_ai_assistant_drafts';
const NOW = '2026-12-19T10:00:00.000Z';
const CHANGED = { response: { code: 'event_changed', message: EVENT_CHANGED } };
const CHANGED_IN_APPLY = { response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY } };

/** The Lyon Open as the Event read finds it: a draft standard Event, never published. */
const LYON: SupabaseRow = {
  id: EVENT,
  organization_id: 'org-1',
  name: 'Lyon Open',
  start_date: '2027-02-13',
  end_date: '2027-02-14',
  city: 'Lyon',
  country: 'FR',
  timezone: 'Europe/Paris',
  event_kind: 'standard',
  photo_mode: 'off',
  status: 'draft',
  first_published_at: null,
};

const MOVE = {
  kind: 'update_event',
  changes: { startDate: '2027-02-20', endDate: '2027-02-21' },
  before: { startDate: '2027-02-13', endDate: '2027-02-14' },
};
const PUBLISH = { kind: 'set_event_status', status: 'published', before: 'draft', announces: true };
const UNPUBLISH = { kind: 'set_event_status', status: 'draft', before: 'published' };

/** A ready draft of `type` holding `actions`. */
const draftRow = (type: string, actions: unknown[]): SupabaseRow => ({
  id: 'draft-1',
  event_id: EVENT,
  draft_type: type,
  status: 'ready',
  applied_at: null,
  source: 'mcp',
  proposed_actions_json: actions,
  updated_at: '2026-12-19T09:00:00.000Z',
  events: { organization_id: 'org-1' },
});

/**
 * The tables; `events` answers each read of the Event in turn from `eventRows` (the last one
 * again once they run out): an Event that changes between two reads.
 */
function seeded(drafts: SupabaseRow[], ...eventRows: SupabaseRow[]) {
  const rest = mockSupabase({
    [DRAFTS]: { rows: drafts, returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
    tournaments: { rows: [] },
    matches: { rows: [] },
    lices: { rows: [] },
    pools: { rows: [] },
    event_referees: { rows: [] },
  });
  const eventReads = (eventRows.length > 0 ? eventRows : [LYON]).map((row) =>
    mockSupabase({ events: { rows: [row] } }),
  );
  let reads = 0;
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table !== 'events') return rest.from(table);
    const read = eventReads[Math.min(reads++, eventReads.length - 1)]!;
    return read.from(table);
  });
  return { rest, eventReads };
}

beforeEach(() => {
  resetHarness();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
  mockUpdateEvent.mockResolvedValue({ id: EVENT });
  mockPublishEvent.mockResolvedValue({ id: EVENT });
  mockUnpublishEvent.mockResolvedValue({ id: EVENT });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('the save of an Event draft: Claude only (design §4b)', () => {
  it('saves a settings draft from Claude as an event_settings draft, ready', async () => {
    const { rest } = seeded([]);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [MOVE], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    const [insert] = writesTo(rest, DRAFTS);
    expect(insert?.row).toMatchObject({
      draft_type: 'event_settings',
      proposed_actions_json: [MOVE],
      status: 'ready',
      source: 'mcp',
    });
  });

  it.each([
    ['update_event', MOVE],
    ['set_event_status', PUBLISH],
  ])(
    'refuses %s from the in-app chat, whatever its model sends: nothing saved',
    async (kind, action) => {
      const { rest } = seeded([]);

      await expect(
        service().createDraftFromAction(EVENT, 'user-1', [action], { source: 'chat' }),
      ).rejects.toThrow(`Unsupported action: ${kind}`);
      expect(rest.writes).toEqual([]);
    },
  );

  it('saves a draft that changes a setting Claude may not change as failed, never ready', async () => {
    const { rest } = seeded([]);
    const action = {
      kind: 'update_event',
      changes: { status: 'published' },
      before: { status: 'draft' },
    };

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
      source: 'mcp',
    });

    expect(draft.status).toBe('failed');
    expect(writesTo(rest, DRAFTS)[0]?.row).toMatchObject({ status: 'failed' });
  });
});

/**
 * Review M2: one owner of type ↔ kind (`ACTION_KIND_TO_DRAFT_TYPE`). An edit of a draft's actions
 * (the PATCH) cannot put another kind into a draft: the five form types keep their words, and
 * Claude's two types hold only their own kind.
 */
describe("an edit of a draft's actions keeps the draft's one kind", () => {
  it.each([
    [
      'tournament_config',
      { kind: 'generate_pools', tournamentId: TOURNAMENT_1, poolCount: 4 },
      'Tournament drafts can only create tournaments',
    ],
    [
      'pool_plan',
      { kind: 'create_tournament', name: 'Sabre Open', slug: 'sabre-open' },
      'Pool drafts can only generate pools',
    ],
    [
      'bracket_plan',
      { kind: 'generate_pools', tournamentId: TOURNAMENT_1, poolCount: 4 },
      'Bracket drafts can only generate brackets',
    ],
    [
      'schedule_grid',
      { kind: 'assign_referee', userId: PERSON_1, role: 'referee', poolId: POOL_1 },
      'Schedule drafts can only schedule matches',
    ],
    [
      'referee_assignments',
      { kind: 'schedule_match', matchId: MATCH_1, liceId: LICE_1, scheduledAt: NOW },
      'Referee drafts can only assign referees',
    ],
    [
      'event_settings',
      { kind: 'generate_pools', tournamentId: TOURNAMENT_1, poolCount: 4 },
      "Event settings drafts can only change the Event's settings",
    ],
    ['event_settings', PUBLISH, "Event settings drafts can only change the Event's settings"],
    ['event_status', MOVE, "Event status drafts can only change the Event's status"],
  ])('a %s draft refuses %o', async (type, action, words) => {
    const { rest } = seeded([draftRow(type, [])]);

    await service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [action] });

    const [write] = writesTo(rest, DRAFTS);
    expect(write?.row).toMatchObject({ status: 'failed' });
    expect(
      (write?.row as { validation_state: { errors: string[] } }).validation_state.errors,
    ).toContain(words);
  });

  it.each([
    ['event_settings', MOVE],
    ['event_status', PUBLISH],
  ])('a %s draft takes its own kind', async (type, action) => {
    const { rest } = seeded([draftRow(type, [])]);

    await service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [action] });

    expect(writesTo(rest, DRAFTS)[0]?.row).toMatchObject({ status: 'ready', error: null });
  });
});

describe("Apply of Claude's Event drafts", () => {
  it('moves the dates through the Event writer, with only the settings the draft changes', async () => {
    const { eventReads } = seeded([draftRow('event_settings', [MOVE])]);

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockUpdateEvent).toHaveBeenCalledTimes(1);
    expect(mockUpdateEvent).toHaveBeenCalledWith(
      EVENT,
      { startDate: '2027-02-20', endDate: '2027-02-21' },
      'user-1',
    );
    // Read twice: before the claim, and again just before the write. Each by the Event's id.
    const [read] = eventReads;
    expect(selectsFor(read!.from, 'events')).toEqual([EVENT_NOW_SELECT, EVENT_NOW_SELECT]);
    expect(filtersFor(read!.from, 'events', 'eq')).toEqual([
      ['id', EVENT],
      ['id', EVENT],
    ]);
  });

  it('refuses before the claim when a setting it changes moved since it was shown', async () => {
    const { rest } = seeded([draftRow('event_settings', [MOVE])], {
      ...LYON,
      end_date: '2027-02-15',
    });

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject(CHANGED);

    expect(rest.writes).toEqual([]);
    expect(mockUpdateEvent).not.toHaveBeenCalled();
  });

  it('refuses before the claim a new start past the end the Event holds now', async () => {
    const action = {
      kind: 'update_event',
      changes: { startDate: '2027-02-20' },
      before: { startDate: '2027-02-13' },
    };
    const { rest } = seeded([draftRow('event_settings', [action])]);

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toThrow(
      END_BEFORE_START,
    );
    expect(rest.writes).toEqual([]);
  });

  it('refuses at the write when the Event changed after the first check: the draft closes', async () => {
    const { rest } = seeded([draftRow('event_settings', [MOVE])], LYON, {
      ...LYON,
      start_date: '2027-03-01',
      end_date: '2027-03-02',
    });

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject(
      CHANGED_IN_APPLY,
    );

    expect(mockUpdateEvent).not.toHaveBeenCalled();
    const [claim, failed] = writesTo(rest, DRAFTS);
    expect(claim?.row).toMatchObject({ status: 'applied' });
    expect(failed?.row).toMatchObject({ status: 'failed' });
  });

  it('refuses at the write, in the same words, an Event that started after the first check', async () => {
    const { rest } = seeded([draftRow('event_status', [PUBLISH])], LYON, {
      ...LYON,
      status: 'running',
    });

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject(
      CHANGED_IN_APPLY,
    );

    expect(mockPublishEvent).not.toHaveBeenCalled();
    expect(writesTo(rest, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });

  it('says each refusal in true words: open before the claim, closed and untouched after', () => {
    expect(EVENT_CHANGED).toBe('The Event changed since this draft was shown. Ask for a new one.');
    expect(EVENT_CHANGED_IN_APPLY).toBe(
      'The Event changed while this draft was being applied; nothing was changed. Ask for a new draft.',
    );
  });

  // "Nothing was changed" holds because the draft's one action is the one refused at its write.
  it('refuses a second Event action, at an edit and at Apply before the claim', async () => {
    const { rest } = seeded([draftRow('event_settings', [])]);
    await service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [MOVE, MOVE] });
    const [edit] = writesTo(rest, DRAFTS);
    expect(edit?.row).toMatchObject({ status: 'failed' });
    expect(
      (edit?.row as { validation_state: { errors: string[] } }).validation_state.errors,
    ).toContain(ONE_EVENT_ACTION);

    const two = seeded([draftRow('event_settings', [MOVE, MOVE])]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toThrow(
      ONE_EVENT_ACTION,
    );
    expect(two.rest.writes).toEqual([]);
    expect(mockUpdateEvent).not.toHaveBeenCalled();
  });

  it('publishes through the Event writer, with its first-publish announcement', async () => {
    seeded([draftRow('event_status', [PUBLISH])]);

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockPublishEvent).toHaveBeenCalledWith(EVENT, 'user-1');
    expect(mockUnpublishEvent).not.toHaveBeenCalled();
  });

  it('puts a published Event back to draft', async () => {
    seeded([draftRow('event_status', [UNPUBLISH])], { ...LYON, status: 'published' });

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockUnpublishEvent).toHaveBeenCalledWith(EVENT, 'user-1');
    expect(mockPublishEvent).not.toHaveBeenCalled();
  });

  it.each(['running', 'completed'])(
    'never puts a %s Event back to draft: the rule refuses before the claim',
    async (status) => {
      const { rest } = seeded([draftRow('event_status', [UNPUBLISH])], { ...LYON, status });

      await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toThrow(
        EVENT_STATUS_RULE,
      );
      expect(rest.writes).toEqual([]);
      expect(mockUnpublishEvent).not.toHaveBeenCalled();
    },
  );

  it('refuses a publish whose announcement changed since it was shown', async () => {
    const { rest } = seeded([draftRow('event_status', [PUBLISH])], { ...LYON, event_kind: 'test' });

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject(CHANGED);
    expect(rest.writes).toEqual([]);
    expect(mockPublishEvent).not.toHaveBeenCalled();
  });
});

describe("an Event draft's words", () => {
  it('read the values the draft stored, not the Event as it is now', async () => {
    const { eventReads } = seeded([draftRow('event_settings', [MOVE])], {
      ...LYON,
      start_date: '2027-03-01',
    });

    const draft = await service().getDraft(EVENT, 'draft-1', 'user-1');

    expect(draft.readable).toEqual([
      {
        kind: 'update_event',
        changes: [
          { field: 'startDate', before: '2027-02-13', after: '2027-02-20' },
          { field: 'endDate', before: '2027-02-14', after: '2027-02-21' },
        ],
        recomputesLeagues: false,
      },
    ]);
    expect(eventReads[0]!.from).not.toHaveBeenCalled();
  });
});
