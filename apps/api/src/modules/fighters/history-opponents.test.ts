import { describe, expect, it } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { failCall, lostOf } from '../../common/testing/failing-call';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { filtersFor, selectsFor } from '../../common/testing/supabase-chain';
import {
  bout,
  DUPONT,
  entry,
  HIDDEN,
  MARTIN,
  profile,
  THIRD,
  worldOf,
} from './head-to-head.fixtures';
import { FightersService } from './fighters.service';
import { historyOpponents } from './history-opponents';

/**
 * The opponents of a public history: the name, and the page it may lead to. "Meetings" needs the
 * slug, and a slug whose page does not answer would say that a hidden profile exists (ruling 174).
 */
const SELECT =
  'id, persons(global_person_id, global_persons(display_name, slug, deleted_at, merged_into_id, account_deleted_at))';

type Row = Record<string, unknown>;
/** Dupont's entry with his profile embedded, `over` changing the profile. */
const embedded = (over: Row = {}, person: Row = {}): Row => ({
  ...entry('fal', DUPONT),
  id: 'opponent',
  persons: {
    global_person_id: DUPONT,
    global_persons: profile(DUPONT, 'Dupont', over),
    ...person,
  },
});

const ask = (entries: Row[], dupont: Row = {}, ids = ['opponent']) => {
  const db = worldOf({ entries, dupont });
  return { db, answer: historyOpponents({ service: db.service } as never, ids) };
};

describe('historyOpponents', () => {
  it('names an opponent and his page, with one read of the entries', async () => {
    const { db, answer } = ask([embedded()]);

    expect(Object.fromEntries(await answer)).toEqual({
      opponent: { name: 'Dupont', slug: 'dupont' },
    });
    expect(selectsFor(db.from, 'registrations')).toEqual([SELECT]);
    expect(filtersFor(db.from, 'registrations', 'in')).toEqual([['id', ['opponent']]]);
  });

  it.each<[string, Row, Row]>([
    ['hidden', {}, HIDDEN],
    ['deleted', { deleted_at: '2026-01-01T00:00:00Z' }, {}],
    ['merged away', { merged_into_id: MARTIN }, {}],
    ['erased', { account_deleted_at: '2026-01-01T00:00:00Z' }, {}],
  ])('keeps the name of a profile %s, with no page', async (_case, embed, row) => {
    const { answer } = ask([embedded(embed)], row);
    expect((await answer).get('opponent')).toEqual({ name: 'Dupont', slug: null });
  });

  it('asks about every opponent of the page in one question', async () => {
    const third = embedded(
      {},
      { global_person_id: THIRD, global_persons: profile(THIRD, 'Third') },
    );
    const { db, answer } = ask([embedded(), { ...third, id: 'third' }], {}, ['opponent', 'third']);

    expect([...(await answer).values()].map(({ slug }) => slug)).toEqual(['dupont', 'third']);
    expect(filtersFor(db.from, 'global_persons', 'in')).toEqual([['id', [DUPONT, THIRD]]]);
  });

  it('leaves out an entry with no profile, and asks nothing about it', async () => {
    const { db, answer } = ask([embedded({}, { global_person_id: null, global_persons: null })]);
    expect((await answer).size).toBe(0);
    expect(selectsFor(db.from, 'global_persons')).toEqual([]);
  });

  it('reads nothing for no opponent', async () => {
    const { db, answer } = ask([], {}, []);
    expect((await answer).size).toBe(0);
    expect(db.from).not.toHaveBeenCalled();
  });

  it('a failed read is a fault, never bouts against nobody', async () => {
    quietFailedCalls();
    const db = worldOf();
    const ran = failCall(db.from, { table: 'registrations', verb: 'select', columns: SELECT });
    await expect(historyOpponents({ service: db.service } as never, ['x'])).rejects.toEqual(
      new OwnWordsError(lostOf('the read of registrations')),
    );
    expect(ran()).toBe(true);
  });
});

describe('the history', () => {
  it("carries each opponent's name and page", async () => {
    const db = worldOf({
      entries: [embedded()],
      bouts: [bout('against him', 'fal', MARTIN, DUPONT, { blue_registration_id: 'opponent' })],
    });
    const service = new FightersService({ service: db.service } as never, undefined as never);

    const { items } = await service.listMatchesPaginated('martin', { limit: 20, offset: 0 });

    const line = items.find((item) => item.id === 'against him');
    expect([line?.opponentName, line?.opponentSlug]).toEqual(['Dupont', 'dupont']);
    // An entry with no profile embedded: named by nothing, with no page.
    const other = items.find((item) => item.id === 'met');
    expect([other?.opponentName, other?.opponentSlug]).toEqual(['', null]);
  });
});
