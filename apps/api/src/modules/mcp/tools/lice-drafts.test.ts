import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../../lices/lice-by-name';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  DRAFT,
  EVENT,
  forbidden,
  harness,
  PISTE_2,
  resetWorld,
  savedDraft,
  sealedIn,
  SHOWN,
  world,
} from './draft-tools.test-helper';
import { draftPistes, type DraftPistesArgs } from './lice-drafts';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_pistes` (slice S4; rulings 1049, 1050, 1057). Marie tells Claude "add Piste 4 in red and
 * Piste 5 to FAL 2026". The tool saves ONE draft of the pistes, after the Event's last one, and
 * answers it in words with a confirmation; nothing in the Event changes before her "yes". FAL 2026
 * has Piste 2, Piste 3 and Arène.
 */

const READABLE = [
  {
    kind: 'create_lices',
    pistes: [
      { name: 'Piste 4', color: '#c0392b' },
      { name: 'Piste 5', color: null },
    ],
  },
];

function run(pistes: DraftPistesArgs['pistes'], event = 'fal-2026') {
  const h = harness();
  return { h, result: draftPistes({ event, pistes }, caller, h.deps) };
}

const STORY = [{ name: ' Piste 4 ', color: '#c0392b' }, { name: 'Piste 5' }];

beforeEach(() => {
  resetWorld();
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'lices_add', readable: READABLE }),
  );
});

describe('draft_pistes saves one draft', () => {
  it('of the pistes, names trimmed, and answers it with its confirmation', async () => {
    const { h, result } = run(STORY);
    const answer = await result;

    expect(createDraftFromAction).toHaveBeenCalledTimes(1);
    expect(createDraftFromAction).toHaveBeenCalledWith(
      EVENT,
      caller.userId,
      [
        {
          kind: 'create_lices',
          lices: [
            { name: 'Piste 4', colorHex: '#c0392b' },
            { name: 'Piste 5', colorHex: null },
          ],
        },
      ],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: READABLE, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ draftId: DRAFT, eventId: EVENT, updatedAt: SHOWN });
    // The Event's pistes, read by its id with the name owner's own select.
    expect(selectsFor(h.supabase.from, 'lices')).toEqual([EVENT_PISTES_SELECT]);
    expect(filtersFor(h.supabase.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
  });

  it("takes a name only another Event's piste has", async () => {
    world.lices = world.lices.filter((row) => row['id'] !== PISTE_2);
    expect(await run([{ name: 'Piste 2' }]).result).toMatchObject({ status: 'ready' });
  });
});

describe('draft_pistes refuses', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run(STORY);
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('an Event it cannot find', async () => {
    expect(await run(STORY, 'nope').result).toEqual({
      refusal: 'No Event "nope" that you can see.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a caller who is not an org admin', async () => {
    assertOrgRole.mockRejectedValue(forbidden());
    expect(await run(STORY).result).toEqual({
      refusal: "Only the organisation's admins can make drafts at FAL 2026.",
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('an Event that is over', async () => {
    world.eventStatus = 'completed';
    expect(await run(STORY).result).toEqual({
      refusal: 'FAL 2026 is over: nothing there can change now.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a name the Event has, case, accents and spaces ignored, naming it as asked', async () => {
    expect(await run([{ name: 'Piste 4' }, { name: ' ARENE ' }]).result).toEqual({
      refusal:
        'FAL 2026 already has a piste named "ARENE": give each new piste a name the Event does not have.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each([
    [
      'a name given twice',
      [{ name: 'Piste 4' }, { name: 'piste 4' }],
      'MyClash cannot add these pistes: The name "piste 4" is given twice.',
    ],
    [
      'a name shaped like an id',
      [{ name: EVENT }],
      'MyClash cannot add these pistes: A piste name cannot be an id.',
    ],
    [
      'a colour that is no #rrggbb',
      [{ name: 'Piste 4', color: 'red' }],
      'MyClash cannot add these pistes: The colour of piste "Piste 4" must be #rrggbb.',
    ],
  ])('%s, before any piste is read', async (_case, pistes, refusal) => {
    const { h, result } = run(pistes);
    const answer = await result;
    expect(answer).toEqual({ refusal });
    expectNoRawIds(answer);
    expect(queriedTables(h.supabase.from)).not.toContain('lices');
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
