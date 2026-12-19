import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../lices/lice-by-name';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED_IN_APPLY } from './event-actions';
import { createLicesAction } from './lice-actions';
import {
  LICE_1,
  LICE_2,
  mockCreateManyLices,
  resetHarness,
  service,
} from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  LYON_PISTES,
  piste,
  savedErrors,
  seeded,
} from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * Claude's piste and venue drafts in the draft engine (slice S4; rulings 1049, 1050, 1057). Marie
 * tells Claude "add four pistes", "rename Piste 4", "delete Piste 3" or "use our venue Gymnase Jean
 * Moulin": each draft holds one action, of its own type, which only Claude makes.
 */

const VENUE = 'f0000000-0000-4000-8000-000000000001';

const ADD = { kind: 'create_lices', lices: [{ name: 'Piste 5', colorHex: null }] };
const RENAME = { kind: 'rename_lice', liceId: LICE_1, before: 'Piste 4', name: 'Finals piste' };
const DELETE = { kind: 'delete_lice', liceId: LICE_1, name: 'Piste 3', bouts: 0, staffLogins: 0 };
const LINK = { kind: 'link_venue', venueId: VENUE, venue: 'Gymnase Jean Moulin', copies: [] };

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
