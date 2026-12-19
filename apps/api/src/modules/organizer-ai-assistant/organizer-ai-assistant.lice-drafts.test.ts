import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type SupabaseRow,
} from '../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../lices/lice-by-name';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import { createLicesAction, renameLiceAction } from './lice-actions';
import {
  LICE_1,
  LICE_2,
  mockCreateManyLices,
  mockSupabaseFrom,
  mockUpdateLice,
  resetHarness,
  service,
} from './organizer-ai-assistant.harness';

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

/** The Lyon Open's pistes as a read finds them, and another Event's. */
const piste = (name: string, id = LICE_1, eventId = EVENT): SupabaseRow => ({
  id,
  event_id: eventId,
  name,
  sort_order: 0,
});
const LYON_PISTES = [piste('Piste 1'), piste('Piste 5', LICE_2, 'event-2')];

/**
 * The tables; `lices` answers each read in turn from `pisteReads` (the last one again once they
 * run out): pistes that change between two reads.
 */
function seeded(drafts: SupabaseRow[], ...pisteReads: SupabaseRow[][]) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Lyon Open' }] },
    [DRAFTS]: { rows: drafts, returning: { id: 'draft-1' } },
    audit_log: { data: null, error: null },
    tournaments: { rows: [] },
    matches: { rows: [] },
    pools: { rows: [] },
    event_referees: { rows: [] },
  });
  const liceReads = (pisteReads.length > 0 ? pisteReads : [LYON_PISTES]).map((rows) =>
    mockSupabase({ lices: { rows } }),
  );
  let reads = 0;
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table !== 'lices') return db.from(table);
    return liceReads[Math.min(reads++, liceReads.length - 1)]!.from(table);
  });
  return { ...db, liceReads };
}

beforeEach(() => {
  resetHarness();
  mockCreateManyLices.mockResolvedValue([]);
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

/** The errors a draft of `action` from Claude was saved with. */
async function savedErrors(action: Record<string, unknown>): Promise<string[]> {
  const db = seeded([]);
  const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
    source: 'mcp',
  });
  expect(draft.status).toBe('failed');
  expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({ status: 'failed' });
  return (draft.validationState as { errors: string[] }).errors;
}

const named = (...names: string[]) =>
  createLicesAction(names.map((name) => ({ name, color: null })));

describe('create_lices: new pistes (ruling 1057 choices 2 and 6)', () => {
  it('saves a draft from Claude, ready, and words each piste the draft stored', async () => {
    const db = seeded([]);
    const action = createLicesAction([
      { name: ' Piste 5 ', color: '#c0392b' },
      { name: 'Piste 6' },
    ]);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [action], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'lices_add',
      proposed_actions_json: [
        {
          kind: 'create_lices',
          lices: [
            { name: 'Piste 5', colorHex: '#c0392b' },
            { name: 'Piste 6', colorHex: null },
          ],
        },
      ],
    });
    expect(draft.readable).toEqual([
      {
        kind: 'create_lices',
        pistes: [
          { name: 'Piste 5', color: '#c0392b' },
          { name: 'Piste 6', color: null },
        ],
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  it.each([
    ['no piste', named(), 'A piste draft adds at least one piste'],
    ['51 pistes', named(...Array.from({ length: 51 }, (_, i) => `P${i}`)), 'At most 50 pistes'],
    ['a name of spaces', named('   '), 'Piste name ""'],
    ['a name over 100 characters', named('x'.repeat(101)), 'Piste name "xxx'],
    ['a name shaped like an id', named(`Piste ${LICE_1}`), 'A piste name cannot be an id'],
    ['a name given twice', named('Piste 5', ' PISTE 5'), 'The name "PISTE 5" is given twice'],
    [
      'a colour that is no #rrggbb',
      createLicesAction([{ name: 'Piste 5', color: 'red' }]),
      'The colour of piste "Piste 5" must be #rrggbb',
    ],
  ])('saves a draft of %s as failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action);
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });

  it('takes 50 pistes', async () => {
    seeded([]);
    const fifty = named(...Array.from({ length: 50 }, (_, i) => `P${i}`));
    const draft = await service().createDraftFromAction(EVENT, 'user-1', [fifty], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
  });

  it("adds them through the pistes' owner, once the Event's pistes are read twice", async () => {
    const action = createLicesAction([{ name: 'Piste 5', color: '#c0392b' }, { name: 'Piste 6' }]);
    const { liceReads } = seeded([draftRow('lices_add', [action])]);

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockCreateManyLices).toHaveBeenCalledTimes(1);
    expect(mockCreateManyLices).toHaveBeenCalledWith(
      EVENT,
      [
        { name: 'Piste 5', colorHex: '#c0392b' },
        { name: 'Piste 6', colorHex: null },
      ],
      'user-1',
    );
    // Before the claim and again at the write: the Event's pistes only, by its id.
    const [read] = liceReads;
    expect(selectsFor(read!.from, 'lices')).toEqual([EVENT_PISTES_SELECT, EVENT_PISTES_SELECT]);
    expect(filtersFor(read!.from, 'lices', 'eq')).toEqual([
      ['event_id', EVENT],
      ['event_id', EVENT],
    ]);
    const order = [
      ['sort_order', { ascending: true }],
      ['id', { ascending: true }],
    ];
    expect(filtersFor(read!.from, 'lices', 'order')).toEqual([...order, ...order]);
  });

  it('refuses before the claim a name a piste of the Event took since: the draft stays open', async () => {
    const db = seeded(
      [draftRow('lices_add', [named('Piste 5')])],
      [...LYON_PISTES, piste(' piste 5 ', LICE_2)],
    );

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: {
        code: 'lice_name_taken',
        message:
          'The Event already has a piste named "Piste 5". Ask for a new draft with another name.',
      },
    });
    expect(db.writes).toEqual([]);
    expect(mockCreateManyLices).not.toHaveBeenCalled();
  });

  it('refuses at the write a name taken after the first check: the draft closes, nothing added', async () => {
    const db = seeded([draftRow('lices_add', [named('Piste 5')])], LYON_PISTES, [
      ...LYON_PISTES,
      piste('Piste 5', LICE_2),
    ]);

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockCreateManyLices).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });
});

/** Piste 1 of the Lyon Open renamed Finals piste, as the tool builds it from the pistes now. */
const TO_FINALS = renameLiceAction({ id: LICE_1, name: 'Piste 1', venue: null }, ' Finals piste ');

describe('rename_lice: one piste renamed (ruling 1057 choice 2)', () => {
  it('saves a draft from Claude, ready, and words it by the names it stored', async () => {
    const db = seeded([]);

    const draft = await service().createDraftFromAction(EVENT, 'user-1', [TO_FINALS], {
      source: 'mcp',
    });

    expect(draft.status).toBe('ready');
    expect(writesTo(db, DRAFTS)[0]?.row).toMatchObject({
      draft_type: 'lice_rename',
      proposed_actions_json: [
        { kind: 'rename_lice', liceId: LICE_1, before: 'Piste 1', name: 'Finals piste' },
      ],
    });
    expect(draft.readable).toEqual([
      { kind: 'rename_lice', before: 'Piste 1', after: 'Finals piste' },
    ]);
    expectNoRawIds(draft.readable);
    // The words are the stored names: a piste deleted since still reads.
    expect(db.liceReads[0]!.from).not.toHaveBeenCalled();
  });

  it.each([
    ['no name it had', { ...TO_FINALS, before: undefined }, 'must hold the name the piste had'],
    ['the name it has', { ...TO_FINALS, name: 'Piste 1' }, 'The piste already has this name'],
    ['a new name shaped like an id', { ...TO_FINALS, name: LICE_2 }, 'cannot be an id'],
    ['a piste named by no id', { ...TO_FINALS, liceId: 'Piste 1' }, 'liceId must be an id'],
  ])('saves a draft of %s as failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action);
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });

  it("renames it through the pistes' owner, once the Event's pistes are read twice", async () => {
    mockUpdateLice.mockResolvedValue({ id: LICE_1 });
    const { liceReads } = seeded([draftRow('lice_rename', [TO_FINALS])]);

    await service().applyDraft(EVENT, 'draft-1', 'user-1');

    expect(mockUpdateLice).toHaveBeenCalledTimes(1);
    expect(mockUpdateLice).toHaveBeenCalledWith(LICE_1, { name: 'Finals piste' }, 'user-1');
    expect(selectsFor(liceReads[0]!.from, 'lices')).toEqual([
      EVENT_PISTES_SELECT,
      EVENT_PISTES_SELECT,
    ]);
    expect(filtersFor(liceReads[0]!.from, 'lices', 'eq')).toEqual([
      ['event_id', EVENT],
      ['event_id', EVENT],
    ]);
  });

  it.each([
    ['renamed since it was shown', [piste('Piste 1bis')]],
    ['gone, or another Event’s', [piste('Piste 1', LICE_1, 'event-2')]],
  ])('refuses before the claim a piste %s: the draft stays open', async (_case, pistes) => {
    const db = seeded([draftRow('lice_rename', [TO_FINALS])], pistes);

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(db.writes).toEqual([]);
    expect(mockUpdateLice).not.toHaveBeenCalled();
  });

  it('refuses before the claim a new name another piste took since', async () => {
    const db = seeded(
      [draftRow('lice_rename', [TO_FINALS])],
      [...LYON_PISTES, piste('FINALS PISTE', LICE_2)],
    );

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: {
        code: 'lice_name_taken',
        message:
          'The Event already has a piste named "Finals piste". Ask for a new draft with another name.',
      },
    });
    expect(db.writes).toEqual([]);
  });

  // m-1: the owner's 404 names the Event or the piste by its id; the page and Claude would show it.
  it.each([
    ['lices_add', named('Piste 5'), mockCreateManyLices, `Event ${LICE_2} not found`],
    ['lice_rename', TO_FINALS, mockUpdateLice, `Lice ${LICE_1} not found`],
  ])(
    'says the owner’s 404 to a %s draft in Apply’s words, with no id',
    async (type, action, owner, why) => {
      owner.mockRejectedValue(new NotFoundException(why));
      const db = seeded([draftRow(type, [action])]);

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
    },
  );

  it('refuses at the write a piste renamed after the first check: the draft closes', async () => {
    const db = seeded([draftRow('lice_rename', [TO_FINALS])], LYON_PISTES, [piste('Piste 1bis')]);

    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(mockUpdateLice).not.toHaveBeenCalled();
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'applied' }),
      expect.objectContaining({ status: 'failed' }),
    ]);
  });
});
