import { ConflictException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../lices/lice-by-name';
import { FOUGHT_PISTE } from '../lices/piste-bouts';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import { deleteLiceAction } from './lice-delete-action';
import {
  LICE_1,
  LICE_2,
  mockDeleteLice,
  mockSupabaseFrom,
  resetHarness,
  service,
} from './organizer-ai-assistant.harness';

/**
 * `delete_lice` in the draft engine (slice S4; rulings 1049, 1050, 1057 choices 3 and 4; review
 * M1, B1). Marie tells Claude "delete Piste 3 of the Lyon Open". The draft stores what the delete
 * reaches as counted then: 2 bouts not yet fought lose their piste, 1 scoring login loses it.
 * Apply deletes it through the pistes' owner only when the piste and both counts are as shown, and
 * never a piste where a bout has been fought.
 */

const EVENT = 'event-1';
const DRAFTS = 'organizer_ai_assistant_drafts';
const STAFF = 'event_staff_lice_assignments';

/** Piste 3 of the Lyon Open, as the tool found it, with 2 bouts and 1 scoring login. */
const DELETE = deleteLiceAction(
  { id: LICE_1, name: 'Piste 3', venue: null },
  { fought: false, bouts: 2, staffLogins: 1 },
);

const draftRow = (actions: unknown[]): SupabaseRow => ({
  id: 'draft-1',
  event_id: EVENT,
  draft_type: 'lice_delete',
  status: 'ready',
  applied_at: null,
  source: 'mcp',
  proposed_actions_json: actions,
  updated_at: '2026-12-19T09:00:00.000Z',
  events: { organization_id: 'org-1' },
});

const bout = (status: string, startedAt: string | null = null, liceId = LICE_1) => ({
  id: `bout-${Math.random()}`,
  lice_id: liceId,
  status,
  started_at: startedAt,
});

/** The Lyon Open as one check reads it: its pistes, the bouts and the scoring logins' pistes. */
interface Check {
  pistes: SupabaseRow[];
  bouts: SupabaseRow[];
  logins: SupabaseRow[];
}

const AS_SHOWN: Check = {
  pistes: [
    { id: LICE_1, event_id: EVENT, name: 'Piste 3', sort_order: 0 },
    { id: LICE_2, event_id: 'event-2', name: 'Piste 3', sort_order: 0 },
  ],
  // Voided bouts, run or not, and another piste's bout count for nothing.
  bouts: [
    bout('scheduled'),
    bout('scheduled'),
    bout('voided', '2026-12-19T08:00:00Z'),
    bout('voided'),
    bout('completed', '2026-12-19T08:00:00Z', LICE_2),
  ],
  logins: [
    { id: 'login-1', lice_id: LICE_1 },
    { id: 'login-2', lice_id: LICE_2 },
  ],
};

/**
 * The tables. Each check of Apply reads the pistes first: that read moves to the next of
 * `checks` (the last one again once they run out), and the bouts and logins answer from it.
 */
function seeded(...checks: Check[]) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open' }] },
    [DRAFTS]: { rows: [draftRow([DELETE])], returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
  });
  const states = (checks.length > 0 ? checks : [AS_SHOWN]).map((check) =>
    mockSupabase({
      lices: { rows: check.pistes },
      matches: { rows: check.bouts },
      [STAFF]: { rows: check.logins },
    }),
  );
  let check = -1;
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'lices') check += 1;
    if (!['lices', 'matches', STAFF].includes(table)) return db.from(table);
    return states[Math.min(Math.max(check, 0), states.length - 1)]!.from(table);
  });
  return { ...db, states };
}

const apply = () => service().applyDraft(EVENT, 'draft-1', 'user-1');

beforeEach(() => {
  resetHarness();
  mockDeleteLice.mockResolvedValue(undefined);
});

describe('delete_lice: the save', () => {
  it('saves a draft from Claude, ready, and words it by what it stored', async () => {
    const db = seeded();
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [DELETE], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'lice_delete',
      proposed_actions_json: [
        { kind: 'delete_lice', liceId: LICE_1, name: 'Piste 3', bouts: 2, staffLogins: 1 },
      ],
    });
    expect(draft.readable).toEqual([
      { kind: 'delete_lice', name: 'Piste 3', bouts: 2, staffLogins: 1 },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    ['no name it had', { ...DELETE, name: '' }, 'must hold the name the piste had'],
    ['a count that is no count', { ...DELETE, bouts: -1 }, 'must hold what it reaches'],
    ['no login count', { ...DELETE, staffLogins: undefined }, 'must hold what it reaches'],
    ['a piste named by no id', { ...DELETE, liceId: 'Piste 3' }, 'liceId must be an id'],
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

describe('delete_lice: Apply', () => {
  it("deletes it through the pistes' owner, once the piste and its reach are read twice", async () => {
    const { states } = seeded();
    await apply();

    expect(mockDeleteLice).toHaveBeenCalledTimes(1);
    expect(mockDeleteLice).toHaveBeenCalledWith(LICE_1, 'user-1');
    const [read] = states;
    expect(selectsFor(read!.from, 'lices')).toEqual([EVENT_PISTES_SELECT, EVENT_PISTES_SELECT]);
    expect(filtersFor(read!.from, 'lices', 'eq')).toEqual([
      ['event_id', EVENT],
      ['event_id', EVENT],
    ]);
    // Each check: the fought probe, then the bouts that lose their piste.
    expect(selectsFor(read!.from, 'matches')).toEqual(['id', 'id', 'id', 'id']);
    expect(filtersFor(read!.from, 'matches', 'eq')).toEqual(Array(4).fill(['lice_id', LICE_1]));
    expect(filtersFor(read!.from, 'matches', 'is')).toEqual(Array(2).fill(['started_at', null]));
    expect(filtersFor(read!.from, 'matches', 'not')).toEqual(
      Array(2).fill(['status', 'in', '(running,paused,completed,voided)']),
    );
    expect(selectsFor(read!.from, STAFF)).toEqual(['id', 'id']);
    expect(filtersFor(read!.from, STAFF, 'eq')).toEqual(Array(2).fill(['lice_id', LICE_1]));
  });

  it.each([
    [
      'renamed since it was shown',
      { ...AS_SHOWN, pistes: [{ id: LICE_1, event_id: EVENT, name: 'Piste 3bis' }] },
    ],
    [
      'gone, or another Event’s',
      { ...AS_SHOWN, pistes: [{ id: LICE_1, event_id: 'event-2', name: 'Piste 3' }] },
    ],
    [
      'with a bout more to lose its piste',
      { ...AS_SHOWN, bouts: [...AS_SHOWN.bouts, bout('scheduled')] },
    ],
    ['with a scoring login less', { ...AS_SHOWN, logins: [] }],
  ])('refuses before the claim a piste %s: the draft stays open', async (_case, now) => {
    const db = seeded(now);

    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(db.writes).toEqual([]);
    expect(mockDeleteLice).not.toHaveBeenCalled();
  });

  it.each([
    ['running', bout('running')],
    ['started, yet scheduled', bout('scheduled', '2026-12-19T09:00:00Z')],
  ])(
    'refuses before the claim a piste with a bout %s, in the owner’s words',
    async (_case, fought) => {
      const db = seeded({ ...AS_SHOWN, bouts: [...AS_SHOWN.bouts, fought] });

      await expect(apply()).rejects.toMatchObject({ response: FOUGHT_PISTE });
      expect(db.writes).toEqual([]);
      expect(mockDeleteLice).not.toHaveBeenCalled();
    },
  );

  it('refuses at the write a count changed after the first check: the draft closes', async () => {
    const db = seeded(AS_SHOWN, { ...AS_SHOWN, logins: [] });

    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockDeleteLice).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });

  it('passes the owner’s refusal of a bout fought after the last check, which deleted nothing', async () => {
    const db = seeded();
    mockDeleteLice.mockRejectedValue(new ConflictException({ ...FOUGHT_PISTE }));
    await expect(apply()).rejects.toMatchObject({ response: FOUGHT_PISTE });
    // Review n2: after the claim the draft closes failed, in words with no id.
    const failed = writesTo(db, DRAFTS).at(-1)?.row as { status: string; error: string };
    expect(failed.status).toBe('failed');
    expect(failed.error).toContain(FOUGHT_PISTE.message);
    expectNoRawIds(failed.error);
  });

  // The owner's 404 names the piste by its id; the page would show it.
  it('says a piste the owner no longer finds in Apply’s words, with no id', async () => {
    const db = seeded();
    mockDeleteLice.mockRejectedValue(new NotFoundException(`Lice ${LICE_1} not found`));

    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    const failed = writesTo(db, DRAFTS).at(-1)?.row as { status: string; error: string };
    expect(failed.status).toBe('failed');
    expectNoRawIds(failed.error);
  });
});
