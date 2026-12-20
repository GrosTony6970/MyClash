import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import {
  mockGeneratePools,
  mockSupabaseFrom,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';

/**
 * Ruling 1045. Marie asks Claude for 4 Pools; Claude shows the draft in the chat and seals the
 * draft's `updated_at` as it was shown. Before her "yes", an edit in MyClash makes it 6 Pools.
 * Her yes was to 4: Claude's Apply and Reject name the draft as shown and refuse a changed one
 * before any claim or write. The page's own Apply and Reject pass nothing and compare nothing.
 */

const DRAFTS = 'organizer_ai_assistant_drafts';
const SHOWN = '2026-12-18T09:00:00.000Z';
const EDITED = '2026-12-18T09:05:00.000Z';
const NOW = '2026-12-18T10:00:00.000Z';
const CHANGED = {
  response: {
    code: 'draft_closed',
    message: 'This draft changed since it was shown. Show it again.',
  },
};

/** The draft as the database holds it now, last written at `updatedAt`. */
function drafts(updatedAt: string) {
  const supabase = mockSupabase({
    [DRAFTS]: {
      rows: [
        {
          id: 'draft-1',
          event_id: 'event-1',
          draft_type: 'pool_plan',
          status: 'ready',
          applied_at: null,
          source: 'mcp',
          proposed_actions_json: [
            { kind: 'generate_pools', tournamentId: TOURNAMENT_1, poolCount: 4 },
          ],
          updated_at: updatedAt,
          events: { organization_id: 'org-1' },
        },
      ],
    },
    tournaments: { rows: [{ id: TOURNAMENT_1, event_id: 'event-1', entrant_kind: 'individual' }] },
    audit_log: { data: null, error: null },
  });
  mockSupabaseFrom.mockImplementation((table: string) => supabase.from(table));
  return supabase;
}

beforeEach(() => {
  resetHarness();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("Claude's Apply of a draft as it was shown", () => {
  it('refuses a draft changed since it was shown, before the claim: nothing written or run', async () => {
    const supabase = drafts(EDITED);

    await expect(
      service().applyDraft('event-1', 'draft-1', 'user-1', { expectedUpdatedAt: SHOWN }),
    ).rejects.toMatchObject(CHANGED);

    expect(supabase.writes).toEqual([]);
    expect(mockGeneratePools).not.toHaveBeenCalled();
  });

  it('applies the draft as shown, and its audit row carries the app', async () => {
    mockGeneratePools.mockResolvedValue({ poolCount: 4 });
    const supabase = drafts(SHOWN);

    await service().applyDraft('event-1', 'draft-1', 'user-1', {
      expectedUpdatedAt: SHOWN,
      auditExtra: { via: 'mcp', clientId: 'client-1', clientName: 'Claude' },
    });

    expect(mockGeneratePools).toHaveBeenCalledTimes(1);
    const [claim] = writesTo(supabase, DRAFTS);
    expect(claim?.filters).toContainEqual({ method: 'eq', args: ['updated_at', SHOWN] });
    expect(writesTo(supabase, 'audit_log').map((w) => w.row)).toEqual([
      {
        actor_user_id: 'user-1',
        action: 'event.ai_assistant_draft_applied',
        entity_type: 'organizer_ai_assistant_draft',
        entity_id: 'draft-1',
        payload_json: {
          via: 'mcp',
          clientId: 'client-1',
          clientName: 'Claude',
          draftType: 'pool_plan',
          actionCount: 1,
          source: 'mcp',
          conversationId: null,
        },
      },
    ]);
  });

  it("the page's Apply passes nothing: an edited draft applies, its audit row as before", async () => {
    mockGeneratePools.mockResolvedValue({ poolCount: 4 });
    const supabase = drafts(EDITED);

    await service().applyDraft('event-1', 'draft-1', 'user-1');

    expect(mockGeneratePools).toHaveBeenCalledTimes(1);
    const [audit] = writesTo(supabase, 'audit_log');
    expect(audit?.row).toMatchObject({
      payload_json: { draftType: 'pool_plan', actionCount: 1, source: 'mcp', conversationId: null },
    });
    expect(Object.keys((audit?.row as { payload_json: object }).payload_json)).toHaveLength(4);
  });
});

/**
 * `apply_draft` tells an Apply's own refusal, in our words, from an owner's after the claim,
 * which can name an id: the engine says when the claim landed.
 */
describe('the claim, as the Apply tells it', () => {
  it('is told once the claim landed, before the actions run', async () => {
    const onClaimed = vi.fn();
    mockGeneratePools.mockImplementation(async () => {
      expect(onClaimed).toHaveBeenCalledTimes(1);
      return { poolCount: 4 };
    });
    drafts(SHOWN);

    await service().applyDraft('event-1', 'draft-1', 'user-1', { onClaimed });

    expect(mockGeneratePools).toHaveBeenCalledTimes(1);
    expect(onClaimed).toHaveBeenCalledTimes(1);
  });

  it('is not told when the Apply refuses before the claim', async () => {
    const onClaimed = vi.fn();
    drafts(EDITED);

    await expect(
      service().applyDraft('event-1', 'draft-1', 'user-1', { expectedUpdatedAt: SHOWN, onClaimed }),
    ).rejects.toMatchObject(CHANGED);

    expect(onClaimed).not.toHaveBeenCalled();
  });
});

describe("Claude's Reject of a draft as it was shown", () => {
  it('refuses a draft changed since it was shown, and writes nothing', async () => {
    const supabase = drafts(EDITED);

    await expect(
      service().updateDraft(
        'event-1',
        'draft-1',
        'user-1',
        { status: 'rejected' },
        { expectedUpdatedAt: SHOWN },
      ),
    ).rejects.toMatchObject(CHANGED);

    expect(supabase.writes).toEqual([]);
  });

  it('rejects the draft as shown, on a write that matches what was shown', async () => {
    const supabase = drafts(SHOWN);

    const draft = await service().updateDraft(
      'event-1',
      'draft-1',
      'user-1',
      { status: 'rejected' },
      { expectedUpdatedAt: SHOWN },
    );

    expect(draft.id).toBe('draft-1');
    const [write] = writesTo(supabase, DRAFTS);
    expect(write?.row).toEqual({
      updated_at: NOW,
      status: 'rejected',
      rejected_at: NOW,
      rejected_by_user_id: 'user-1',
      people_emails: null,
    });
    expect(write?.filters).toEqual([
      { method: 'eq', args: ['id', 'draft-1'] },
      { method: 'eq', args: ['event_id', 'event-1'] },
      { method: 'in', args: ['status', ['draft', 'ready', 'failed']] },
      { method: 'is', args: ['applied_at', null] },
      { method: 'eq', args: ['updated_at', SHOWN] },
    ]);
    expect(selectsFor(supabase.from, DRAFTS)).toEqual(['*, events(organization_id)', '*']);
  });

  it("names the app in its audit row, the reject's own fields last", async () => {
    const supabase = drafts(SHOWN);

    await service().updateDraft(
      'event-1',
      'draft-1',
      'user-1',
      { status: 'rejected' },
      {
        expectedUpdatedAt: SHOWN,
        // An extra cannot overwrite the row's own fields.
        auditExtra: { via: 'mcp', clientId: 'client-1', clientName: 'Claude', status: 'ready' },
      },
    );

    expect(writesTo(supabase, 'audit_log').map((w) => w.row)).toEqual([
      {
        actor_user_id: 'user-1',
        action: 'event.ai_assistant_draft_updated',
        entity_type: 'organizer_ai_assistant_draft',
        entity_id: 'draft-1',
        payload_json: {
          via: 'mcp',
          clientId: 'client-1',
          clientName: 'Claude',
          status: 'rejected',
          draftType: 'pool_plan',
        },
      },
    ]);
  });
});
