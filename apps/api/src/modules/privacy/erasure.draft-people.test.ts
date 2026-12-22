/**
 * Who both erasures take for the person in Claude's drafts (ruling 1067), by what the database says of
 * them. Marie's Event has drafts that name Paul Martin in more than one way.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { failCall } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import { eraseFromDrafts, namedInDrafts } from './draft-names';
import {
  addPeople,
  DELETED,
  DOORS,
  DRAFTS,
  draft,
  entrant,
  MARKER,
  NAMESAKE,
  NAMESAKE_PROFILE,
  OPEN,
  PROFILE,
  register,
  ROW,
  world,
} from './erasure-drafts.fixtures';

afterEach(() => vi.restoreAllMocks());

describe.each(DOORS)('%s', (_, erase) => {
  // An organiser deleted Paul's Person and added them again: the older draft holds an id no row has.
  it('knows them by the name beside the id of a deleted Person or profile; a namesake keeps it', async () => {
    const roster = (...off: unknown[]) => [{ kind: 'update_referees', off }];
    const w = world([
      draft('d', 'e-1', register(entrant(DELETED), entrant(NAMESAKE))),
      draft('referees', 'e-2', roster(entrant(DELETED), entrant(NAMESAKE_PROFILE))),
      // The chat's model made this id up: it is asked of no table, and names nobody.
      draft('made up', 'e-1', register(entrant('paul-1')), { status: 'failed', applied_at: null }),
    ]);
    await erase(w);
    const gone = { personId: DELETED, name: MARKER };
    expect(w.actionsOf('d')).toEqual(register(gone, entrant(NAMESAKE)));
    expect(w.actionsOf('referees')).toEqual(roster(gone, entrant(NAMESAKE_PROFILE)));
    expect(w.actionsOf('made up')).toEqual(register({ personId: 'paul-1', name: MARKER }));
  });

  // The first list said "Paul Martn"; the organiser corrected it on the roster since.
  it('knows them by a name another draft gives beside their id, and by their HEMA Ratings id', async () => {
    const typo = { givenName: 'Paul', familyName: 'Martn' };
    const w = world([
      draft('list', 'e-1', addPeople(typo)),
      draft(
        'numbered',
        'e-1',
        addPeople({ givenName: 'P.', familyName: 'M.', hemaRatingsId: '1234' }),
      ),
      draft('taught', 'e-2', register(entrant(ROW, 'Paul Martn'))),
    ]);
    await erase(w);
    const gone = addPeople({ givenName: MARKER, familyName: '' });
    expect(w.actionsOf('list')).toEqual(gone);
    expect(w.actionsOf('numbered')).toEqual(gone);
    expect(w.actionsOf('taught')).toEqual(register({ personId: ROW, name: MARKER }));
  });

  it('learns a name that shares one word with theirs, however that word is spelled', async () => {
    const w = world(
      [
        draft('list', 'e-1', addPeople({ givenName: 'Soren', familyName: 'Brg' })),
        draft('taught', 'e-1', register(entrant(ROW, 'Soren Brg'))),
      ],
      undefined,
      { row: { given_name: 'Søren', family_name: 'Berg' } },
    );
    await erase(w);
    expect(w.actionsOf('list')).toEqual(addPeople({ givenName: MARKER, familyName: '' }));
  });

  // Anna cancelled, and Marie typed "Paul Martin" over Anna's row: the row kept its id.
  it('does not learn the name of whoever had their row before, not even by a name it learned', async () => {
    const anna = { givenName: 'Anna', familyName: 'Blanc' };
    const w = world([
      draft('list', 'e-1', addPeople(anna, { givenName: 'Paul', familyName: 'Martn' })),
      draft('taught', 'e-1', register(entrant(ROW, 'Paul MARTN'), entrant(ROW, 'Paul Blanc'))),
      draft('was Anna', 'e-1', register(entrant(ROW, 'Anna Blanc'))),
    ]);
    await erase(w);
    expect(w.actionsOf('list')).toEqual(addPeople(anna, { givenName: MARKER, familyName: '' }));
    // The id itself is Paul's now: beside it, any name goes.
    expect(w.actionsOf('was Anna')).toEqual(register({ personId: ROW, name: MARKER }));
  });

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

  // The same, and two drafts were saved between the two tries: one names Paul beside the id, one does not.
  it('learns the name from a draft when an earlier try replaced it everywhere else', async () => {
    const renamed = { given_name: MARKER, family_name: '' };
    const w = world(
      [
        draft('list', 'e-1', addPeople({ givenName: 'Paul', familyName: 'Martin' })),
        draft('taught', 'e-1', register(entrant(ROW))),
      ],
      undefined,
      { row: renamed, profile: { ...renamed, display_name: MARKER } },
    );
    await erase(w);
    expect(w.actionsOf('list')).toEqual(addPeople({ givenName: MARKER, familyName: '' }));
    expect(w.actionsOf('taught')).toEqual(register({ personId: ROW, name: MARKER }));
  });

  // The same, and Marie's list at another Event gives a third spelling beside their address.
  it('looks for the name at their address beside a name a draft taught, in the Event of that list only', async () => {
    const renamed = { given_name: MARKER, family_name: '' };
    const typed = addPeople({ givenName: 'Pol', familyName: 'M.' });
    const w = world(
      [
        draft('taught', 'e-1', register(entrant(ROW))),
        draft('waiting', 'e-8', typed, { ...OPEN, people_emails: ['paul@example.test'] }),
        draft('superseded', 'e-8', typed),
        draft('by the taught name', 'e-8', addPeople({ givenName: 'Paul', familyName: 'Martin' })),
        draft('elsewhere', 'e-2', typed),
      ],
      undefined,
      {
        row: { ...renamed, email: 'paul@example.test' },
        profile: { ...renamed, display_name: MARKER },
      },
    );
    await erase(w);
    const gone = addPeople({ givenName: MARKER, familyName: '' });
    for (const id of ['waiting', 'superseded', 'by the taught name'])
      expect(w.actionsOf(id)).toEqual(gone);
    expect(w.actionsOf('taught')).toEqual(register({ personId: ROW, name: MARKER }));
    expect(w.actionsOf('elsewhere')).toEqual(typed);
  });
});

describe('the drafts as they are read', () => {
  const REACH = { globalPersonIds: [PROFILE], personIds: [ROW] };
  const run = (w: ReturnType<typeof world>) =>
    eraseFromDrafts(w.db.service as never, namedInDrafts(PROFILE), REACH);
  const twice = () =>
    world([
      draft('d', 'e-1', register(entrant(DELETED), entrant(NAMESAKE))),
      draft('e', 'e-1', register(entrant(ROW), entrant(NAMESAKE), entrant('paul-1'))),
    ]);

  it('the ids beside their name are asked of both tables, once each, page after page, and no other id is', async () => {
    const w = twice();
    await run(w);
    for (const table of ['persons', 'global_persons']) {
      const asked = filtersFor(w.db.from, table, 'in').slice(1);
      expect(new Set(asked.map((args) => JSON.stringify(args)))).toEqual(
        new Set([JSON.stringify(['id', [DELETED, NAMESAKE]])]),
      );
      expect(selectsFor(w.db.from, table).slice(1)).toEqual(asked.map(() => 'id'));
      expect(filtersFor(w.db.from, table, 'order')).toEqual(asked.map(() => ['id']));
    }
    expect(filtersFor(w.db.from, 'persons', 'gt')).toEqual([['id', NAMESAKE]]);
  });

  it('a write that fails half-way leaves the name where the next try learns it', async () => {
    quietFailedCalls();
    const typo = { givenName: 'Paul', familyName: 'Martn' };
    const w = world([
      draft('a', 'e-1', register(entrant(ROW, 'Paul Martn'))),
      draft('b', 'e-1', addPeople(typo)),
      draft('c', 'e-1', addPeople(typo)),
    ]);
    const ask = w.db.from.getMockImplementation()!;
    failCall(w.db.from, { table: DRAFTS, verb: 'update', nth: 2 });
    await expect(run(w)).rejects.toThrow(`the write of ${DRAFTS}`);

    w.db.from.mockImplementation(ask);
    await run(w);
    expect(JSON.stringify(w.rows)).not.toContain('Martn');
  });

  it.each(['persons', 'global_persons'])('a read of %s that fails is thrown', async (table) => {
    quietFailedCalls();
    const w = twice();
    failCall(w.db.from, { table, verb: 'select', columns: 'id' });
    await expect(run(w)).rejects.toThrow(`the read of ${table}`);
    expect(w.db.writes).toEqual([]);
  });
});
