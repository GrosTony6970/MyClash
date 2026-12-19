import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../../lices/lice-by-name';
import {
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  harness,
  id,
  PISTE_3,
  resetWorld,
  savedDraft,
  world,
} from './draft-tools.test-helper';
import { draftPisteRename } from './lice-drafts';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_piste_rename` (slice S4; rulings 1049, 1050, 1057). Marie tells Claude "rename Piste 3 of
 * FAL 2026 to Finals piste". The tool finds the piste by its whole name and saves ONE draft of its
 * new name, with the name it has now; nothing changes before her "yes". FAL 2026 has Piste 2,
 * Piste 3 and Arène.
 */

const READABLE = [{ kind: 'rename_lice', before: 'Piste 3', after: 'Finals piste' }];

function run(piste: string, name = 'Finals piste') {
  const h = harness();
  return { h, result: draftPisteRename({ event: 'fal-2026', piste, name }, caller, h.deps) };
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0];

beforeEach(() => {
  resetWorld();
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'lice_rename', readable: READABLE }),
  );
});

describe('draft_piste_rename saves one draft', () => {
  it('of the piste found by its whole name, with the name it has now', async () => {
    const { h, result } = run(' piste 3 ', ' Finals piste ');
    const answer = await result;

    expect(savedAction()).toEqual({
      kind: 'rename_lice',
      liceId: PISTE_3,
      before: 'Piste 3',
      name: 'Finals piste',
    });
    expect(answer).toEqual({ draft: READABLE, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(selectsFor(h.supabase.from, 'lices')).toEqual([EVENT_PISTES_SELECT]);
    expect(filtersFor(h.supabase.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
  });

  it('of one of two pistes of a name, named with its venue (review M3)', async () => {
    const gym = { name: 'Gymnase Jean Moulin' };
    world.lices = [...world.lices, { id: id(44), event_id: EVENT, name: 'Piste 3', venues: gym }];
    await run('Piste 3 (Gymnase Jean Moulin)').result;
    expect(savedAction()).toMatchObject({ liceId: id(44), before: 'Piste 3' });
  });
});

describe('draft_piste_rename refuses', () => {
  it('in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run('Piste 3');
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a part of a name, listing the pistes', async () => {
    expect(await run('Piste').result).toEqual({
      refusal: 'No piste "Piste" at FAL 2026; its pistes are: Piste 2, Piste 3, Arène.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  // Review m-3: a name made in MyClash's forms may hold an id; Claude may send one.
  it('a name it does not find, wording no stored name nor asked text that holds an id', async () => {
    world.lices = [...world.lices, { id: id(44), event_id: EVENT, name: `Piste ${id(9)}` }];
    const answer = await run(`Piste ${id(8)}`).result;
    expect(answer).toEqual({
      refusal:
        'No piste of that name at FAL 2026; its pistes are: Piste 2, Piste 3, Arène, a piste ' +
        'with no readable name.',
    });
    expectNoRawIds(answer);
  });

  it('a name two pistes share, asking which one by venue', async () => {
    const gym = { name: 'Gymnase Jean Moulin' };
    world.lices = [...world.lices, { id: id(44), event_id: EVENT, name: 'Piste 3', venues: gym }];
    expect(await run('Piste 3').result).toEqual({
      refusal:
        'Several pistes at FAL 2026 are "Piste 3": say which one, Piste 3 (no venue) or ' +
        'Piste 3 (Gymnase Jean Moulin).',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('a new name another piste has, case, accents and spaces ignored', async () => {
    expect(await run('Piste 3', ' ARENE ').result).toEqual({
      refusal:
        'FAL 2026 already has a piste named "ARENE": give the piste a name the Event does not have.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it.each([
    [
      'the name it has',
      'Piste 3',
      'MyClash cannot rename this piste: The piste already has this name.',
    ],
    [
      'a new name shaped like an id',
      EVENT,
      'MyClash cannot rename this piste: A piste name cannot be an id.',
    ],
    ['a new name of spaces', '   ', 'MyClash cannot rename this piste: Piste name ""'],
  ])('%s', async (_case, name, refusal) => {
    const answer = (await run('Piste 3', name).result) as { refusal: string };
    expect(answer.refusal).toContain(refusal);
    expectNoRawIds(answer);
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });
});
