import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import {
  mockSupabaseFrom,
  resetHarness,
  service,
  MATCH_1,
  MATCH_2,
  LICE_1,
  LICE_2,
} from './organizer-ai-assistant.harness';

/**
 * Calls S and T (MCP slice 4b). Marie asks the in-app chat to make 4 Pools: the chat saves a
 * draft of one action, `source = 'chat'`, and its AI usage is the chat's. Later she asks Claude
 * to put two Matches on pistes: Claude saves ONE draft of two actions through the MCP server,
 * `source = 'mcp'`, and MyClash spent no AI usage on it (call D). The row and its audit row say
 * which, whole.
 */

const EVENT = 'event-1';
const TOURNAMENT = '11111111-1111-4111-8111-111111111111';
const DRAFTS = 'organizer_ai_assistant_drafts';

function seeded(drafts: SupabaseRow[] = []) {
  const supabase = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Spring Open' }] },
    tournaments: { rows: [{ id: TOURNAMENT, event_id: EVENT, entrant_kind: 'individual' }] },
    [DRAFTS]: { rows: drafts, returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
    // The answer names the placements' Matches and pistes (call U); this suite is about the row.
    matches: { rows: [] },
    lices: { rows: [] },
  });
  mockSupabaseFrom.mockImplementation((table: string) => supabase.from(table));
  return supabase;
}

/** The clock, pinned so the supersede's timestamps can be asserted whole. */
const NOW = '2026-12-18T10:00:00.000Z';

/** What the supersede writes on each older draft from Claude. */
const SUPERSEDED = {
  status: 'rejected',
  rejected_at: NOW,
  rejected_by_user_id: 'user-1',
  updated_at: NOW,
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW));
});
afterEach(() => {
  vi.useRealTimers();
});

const rowsTo = (supabase: ReturnType<typeof seeded>, table: string) =>
  writesTo(supabase, table).map((write) => ({ op: write.op, row: write.row }));

const pools = { kind: 'generate_pools', tournamentId: TOURNAMENT, poolCount: 4 };
const placements = [
  {
    kind: 'schedule_match',
    matchId: MATCH_1,
    liceId: LICE_1,
    scheduledAt: '2026-12-05T13:30:00.000Z',
  },
  {
    kind: 'schedule_match',
    matchId: MATCH_2,
    liceId: LICE_2,
    scheduledAt: '2026-12-05T13:45:00.000Z',
  },
];

describe('createDraftFromAction, by source', () => {
  beforeEach(resetHarness);

  it("saves the chat's draft of one action with the chat's usage feature", async () => {
    const supabase = seeded();

    await service().createDraftFromAction(EVENT, 'user-1', [pools], {
      source: 'chat',
      conversationId: 'chat-1',
      summary: 'Four pools.',
      tournamentId: TOURNAMENT,
    });

    expect(rowsTo(supabase, DRAFTS)).toEqual([
      {
        op: 'insert',
        row: {
          event_id: EVENT,
          tournament_id: TOURNAMENT,
          actor_user_id: 'user-1',
          draft_type: 'pool_plan',
          prompt: 'Four pools.',
          summary: 'Four pools.',
          proposed_actions_json: [pools],
          validation_state: { ok: true, warnings: [], errors: [] },
          status: 'ready',
          error: null,
          ai_usage_feature: 'organizer_chat',
          source: 'chat',
          conversation_id: 'chat-1',
        },
      },
    ]);
    expect(rowsTo(supabase, 'audit_log')).toEqual([
      {
        op: 'insert',
        row: {
          actor_user_id: 'user-1',
          action: 'event.ai_assistant_draft_created',
          entity_type: 'organizer_ai_assistant_draft',
          entity_id: 'draft-1',
          payload_json: {
            draftType: 'pool_plan',
            status: 'ready',
            source: 'chat',
            conversationId: 'chat-1',
          },
        },
      },
    ]);
  });

  it("saves Claude's draft of several actions, with no usage feature of ours and the audit extra", async () => {
    const supabase = seeded();

    await service().createDraftFromAction(EVENT, 'user-1', placements, {
      source: 'mcp',
      auditExtra: { via: 'mcp', clientId: 'client-1', clientName: 'Claude' },
    });

    expect(rowsTo(supabase, DRAFTS)).toEqual([
      // The supersede (design §4b), before the save; it found no older draft.
      { op: 'update', row: SUPERSEDED },
      {
        op: 'insert',
        row: {
          event_id: EVENT,
          tournament_id: null,
          actor_user_id: 'user-1',
          draft_type: 'schedule_grid',
          prompt: 'Claude proposed: schedule_match',
          summary: null,
          proposed_actions_json: placements,
          validation_state: { ok: true, warnings: [], errors: [] },
          status: 'ready',
          error: null,
          source: 'mcp',
          conversation_id: null,
        },
      },
    ]);
    expect(rowsTo(supabase, 'audit_log')).toEqual([
      {
        op: 'insert',
        row: {
          actor_user_id: 'user-1',
          action: 'event.ai_assistant_draft_created',
          entity_type: 'organizer_ai_assistant_draft',
          entity_id: 'draft-1',
          payload_json: {
            via: 'mcp',
            clientId: 'client-1',
            clientName: 'Claude',
            draftType: 'schedule_grid',
            status: 'ready',
            source: 'mcp',
            conversationId: null,
          },
        },
      },
    ]);
  });

  it("stores the caller's own prompt when it names one", async () => {
    const supabase = seeded();

    await service().createDraftFromAction(EVENT, 'user-1', [pools], {
      source: 'mcp',
      prompt: 'Make 4 Pools in the Longsword Open',
    });

    const write = rowsTo(supabase, DRAFTS).find((w) => w.op === 'insert');
    expect((write?.row as Record<string, unknown>)['prompt']).toBe(
      'Make 4 Pools in the Longsword Open',
    );
  });

  it('refuses actions of two kinds before it reads a Tournament or saves anything', async () => {
    const supabase = seeded();

    await expect(
      service().createDraftFromAction(EVENT, 'user-1', [pools, placements[0]!], { source: 'mcp' }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'A draft holds actions of one kind, not generate_pools, schedule_match',
    });

    expect(queriedTables(supabase.from)).toEqual(['events']);
    expect(supabase.writes).toEqual([]);
  });

  it('refuses an empty list of actions', async () => {
    const supabase = seeded();

    await expect(
      service().createDraftFromAction(EVENT, 'user-1', [], { source: 'mcp' }),
    ).rejects.toMatchObject({ status: 400, message: 'A draft needs at least one action' });

    expect(queriedTables(supabase.from)).toEqual(['events']);
    expect(supabase.writes).toEqual([]);
  });

  // `constructor` and `toString` are keys every object inherits: only the map's own kinds count.
  it.each(['delete_event', 'constructor', 'toString', '__proto__'])(
    'refuses the unknown kind %s before it reads a Tournament or saves anything',
    async (kind) => {
      const supabase = seeded();

      await expect(
        service().createDraftFromAction(EVENT, 'user-1', [{ kind, tournamentId: TOURNAMENT }], {
          source: 'mcp',
        }),
      ).rejects.toMatchObject({ status: 400, message: `Unsupported action: ${kind}` });

      expect(queriedTables(supabase.from)).toEqual(['events']);
      expect(supabase.writes).toEqual([]);
    },
  );
});

/**
 * Design §4b. Marie asks Claude for 4 Pools and lets the confirmation expire; she asks again for
 * 6. The 4-Pools draft must not stay appliable: the new draft from Claude rejects the same
 * person's older open drafts from Claude of its type at the Event, each with its audit row.
 */
describe('a new draft from Claude supersedes the older one', () => {
  beforeEach(resetHarness);

  const older = (id: string, over: SupabaseRow = {}): SupabaseRow => ({
    id,
    event_id: EVENT,
    actor_user_id: 'user-1',
    source: 'mcp',
    draft_type: 'pool_plan',
    status: 'ready',
    applied_at: null,
    ...over,
  });

  it("rejects the person's open drafts from Claude of that type, and no other", async () => {
    const supabase = seeded([
      older('old-ready'),
      older('old-failed', { status: 'failed' }),
      older('other-type', { draft_type: 'schedule_grid' }),
      older('other-person', { actor_user_id: 'user-2' }),
      older('from-the-chat', { source: 'chat' }),
      older('applied', { status: 'applied', applied_at: NOW }),
      older('apply-stopped', { status: 'failed', applied_at: NOW }),
      older('other-event', { event_id: 'event-2' }),
    ]);

    await service().createDraftFromAction(EVENT, 'user-1', [pools], { source: 'mcp' });

    const [supersede, save] = writesTo(supabase, DRAFTS);
    expect(supersede).toMatchObject({ op: 'update', row: SUPERSEDED });
    expect(supersede?.filters).toEqual([
      { method: 'eq', args: ['event_id', EVENT] },
      { method: 'eq', args: ['actor_user_id', 'user-1'] },
      { method: 'eq', args: ['source', 'mcp'] },
      { method: 'eq', args: ['draft_type', 'pool_plan'] },
      { method: 'in', args: ['status', ['draft', 'ready', 'failed']] },
      { method: 'is', args: ['applied_at', null] },
    ]);
    // The supersede reads back the ids it rejected; the save reads back its row.
    expect(selectsFor(supabase.from, DRAFTS)).toEqual(['id', '*']);
    expect(save?.op).toBe('insert');
    const audits = rowsTo(supabase, 'audit_log').map((a) => a.row as Record<string, unknown>);
    expect(audits.slice(0, 2)).toEqual(
      ['old-ready', 'old-failed'].map((id) => ({
        actor_user_id: 'user-1',
        action: 'event.ai_assistant_draft_updated',
        entity_type: 'organizer_ai_assistant_draft',
        entity_id: id,
        payload_json: { status: 'rejected', draftType: 'pool_plan', reason: 'superseded' },
      })),
    );
    expect(audits.slice(2).map((a) => a['action'])).toEqual(['event.ai_assistant_draft_created']);
  });

  it("leaves the chat's drafts alone: a draft from the chat supersedes nothing", async () => {
    const supabase = seeded([older('old-ready', { source: 'chat' })]);

    await service().createDraftFromAction(EVENT, 'user-1', [pools], { source: 'chat' });

    expect(writesTo(supabase, DRAFTS).map((w) => w.op)).toEqual(['insert']);
  });
});
