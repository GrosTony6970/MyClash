import { beforeEach, describe, expect, it } from 'vitest';
import { mockSupabase, writesTo, type SupabaseRow } from '../../common/testing/supabase-chain';
import { LICE_1, mockSupabaseFrom, resetHarness, service } from './organizer-ai-assistant.harness';

/**
 * Claude's piste and venue drafts in the draft engine (slice S4; rulings 1049, 1050, 1057). Marie
 * tells Claude "add four pistes", "rename Piste 4", "delete Piste 3" or "use our venue Gymnase Jean
 * Moulin": each draft holds one action, of its own type, which only Claude makes.
 */

const EVENT = 'event-1';
const DRAFTS = 'organizer_ai_assistant_drafts';
const VENUE = 'f0000000-0000-4000-8000-000000000001';

const ADD = { kind: 'create_lices', lices: [{ name: 'Piste 5', colorHex: null }] };
const RENAME = { kind: 'rename_lice', liceId: LICE_1, before: 'Piste 4', name: 'Finals piste' };
const DELETE = { kind: 'delete_lice', liceId: LICE_1, name: 'Piste 3', bouts: 0, staffLogins: 0 };
const LINK = { kind: 'link_venue', venueId: VENUE, venue: 'Gymnase Jean Moulin', copies: [] };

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

function seeded(drafts: SupabaseRow[]) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open' }] },
    [DRAFTS]: { rows: drafts, returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
    tournaments: { rows: [] },
    matches: { rows: [] },
    lices: { rows: [] },
    pools: { rows: [] },
    event_referees: { rows: [] },
  });
  mockSupabaseFrom.mockImplementation(db.from);
  return db;
}

beforeEach(() => {
  resetHarness();
});

describe('the save of a piste draft: Claude only (design §4b)', () => {
  it('refuses a piste kind from the in-app chat, whatever its model sends: nothing saved', async () => {
    const db = seeded([]);

    await expect(
      service().createDraftFromAction(EVENT, 'user-1', [ADD], { source: 'chat' }),
    ).rejects.toThrow('Unsupported action: create_lices');
    expect(db.writes).toEqual([]);
  });
});

/**
 * One owner of type ↔ kind (`ACTION_KIND_TO_DRAFT_TYPE`): an edit of a draft's actions (the PATCH)
 * cannot put another piste kind into a piste draft.
 */
describe("an edit of a piste draft's actions keeps the draft's one kind", () => {
  it.each([
    ['lices_add', RENAME, 'Piste drafts can only add pistes'],
    ['lice_rename', ADD, 'Piste rename drafts can only rename a piste'],
    ['lice_delete', RENAME, 'Piste delete drafts can only delete a piste'],
    ['venue_link', DELETE, 'Venue drafts can only link a venue to the Event'],
    ['lices_add', LINK, 'Piste drafts can only add pistes'],
  ])('a %s draft refuses %o', async (type, action, words) => {
    const db = seeded([draftRow(type, [])]);

    await service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [action] });

    const [write] = writesTo(db, DRAFTS);
    expect(write?.row).toMatchObject({ status: 'failed' });
    expect(
      (write?.row as { validation_state: { errors: string[] } }).validation_state.errors,
    ).toContain(words);
  });
});
