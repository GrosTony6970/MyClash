import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, selectsFor, writesTo } from '../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../lices/lice-by-name';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import { createLicesAction, renameLiceAction } from './lice-actions';
import {
  LICE_1,
  LICE_2,
  mockCreateManyLices,
  mockUpdateLice,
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
 * Claude's rename of one piste in the draft engine (slice S4; rulings 1049, 1050, 1057 choice 2).
 * Marie tells Claude "rename Piste 4 to Finals piste": the draft holds one action, of its own type,
 * which only Claude makes. Split out of `organizer-ai-assistant.lice-drafts.test.ts`.
 */

const named = (...names: string[]) =>
  createLicesAction(names.map((name) => ({ name, color: null })));

beforeEach(() => {
  resetHarness();
  mockCreateManyLices.mockResolvedValue([]);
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
