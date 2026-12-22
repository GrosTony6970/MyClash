/**
 * Who both erasures take for the person in Claude's drafts (ruling 1067), by what the database says of
 * them. Marie's Event has drafts that name Paul Martin in more than one way.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { addPeople, DOORS, DRAFTS, draft, MARKER, OPEN, world } from './erasure-drafts.fixtures';

afterEach(() => vi.restoreAllMocks());

describe.each(DOORS)('%s', (_, erase) => {
  it('knows them by the name their profile shows, beside the one on the roster', async () => {
    const list = addPeople({ givenName: 'Paulo', familyName: 'le Rouge' });
    const profile = { display_name: 'Paulo le Rouge' };
    const w = world([draft('d', 'e-1', list)], undefined, { profile });
    await erase(w);
    expect(w.actionsOf('d')).toEqual(addPeople({ givenName: MARKER, familyName: '' }));
  });

  // An anonymisation that stopped half-way renamed the rows already. A draft made since says that name.
  it('does not take a name it has replaced already for theirs', async () => {
    const renamed = { given_name: MARKER, family_name: '' };
    const skipped = [{ name: MARKER, reason: 'already_on_roster' }];
    const actions = [{ kind: 'add_people', people: [], skipped }];
    const w = world([draft('d', 'e-1', actions, OPEN)], undefined, {
      row: renamed,
      profile: { ...renamed, display_name: MARKER },
    });
    expect(await erase(w)).toMatchObject({ [DRAFTS]: 0, [`${DRAFTS}.names`]: 0 });
    expect(w.find('d')).toMatchObject({ ...OPEN, proposed_actions_json: actions });
  });
});
