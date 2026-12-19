import { beforeEach, describe, expect, it } from 'vitest';
import { filtersFor, queriedTables, selectsFor } from '../../../common/testing/supabase-chain';
import { EVENT_PISTES_SELECT } from '../../lices/lice-by-name';
import { FOUGHT_STATUSES } from '../../matches/fought-match';
import {
  ARENE,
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
import { draftPisteDelete } from './lice-drafts';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_piste_delete` (slice S4; rulings 1049, 1050, 1057 choices 3 and 4; review M1, B1). Marie
 * tells Claude "delete Piste 3 of FAL 2026". The tool finds the piste by its whole name and saves
 * ONE draft that holds what the delete reaches: its bouts not yet fought, which lose their piste,
 * and its scoring logins, which lose it. A piste where a bout has been fought is refused before any
 * draft. FAL 2026 has Piste 2, Piste 3 and Arène.
 */

const READABLE = [{ kind: 'delete_lice', name: 'Piste 3', bouts: 2, staffLogins: 1 }];

const onPiste = (status: string, startedAt: string | null = null, liceId = PISTE_3) => ({
  id: id(600 + world.matches.length),
  lice_id: liceId,
  status,
  started_at: startedAt,
});

function run(piste: string) {
  const h = harness();
  return { h, result: draftPisteDelete({ event: 'fal-2026', piste }, caller, h.deps) };
}

type From = ReturnType<typeof harness>['supabase']['from'];

/** Every argument list `select` got on `table`, its options too (`selectsFor` keeps the first). */
const selectArgs = (from: From, table: string) =>
  from.mock.calls.flatMap(([queried], index) => {
    const call = from.mock.results[index];
    return queried === table && call?.type === 'return' ? call.value.select.mock.calls : [];
  });

/**
 * Review m3: the reads of what the delete reaches, whole (the double ignores projections and
 * filters): one fought bout at most, the bouts not fought nor voided, the scoring logins, counted.
 */
function expectReachReads(from: From): void {
  const counted = { count: 'exact', head: true };
  expect(selectArgs(from, 'matches')).toEqual([['id'], ['id', counted]]);
  expect(filtersFor(from, 'matches', 'eq')).toEqual([
    ['lice_id', PISTE_3],
    ['lice_id', PISTE_3],
  ]);
  expect(filtersFor(from, 'matches', 'neq')).toEqual([['status', 'voided']]);
  expect(filtersFor(from, 'matches', 'or')).toEqual([
    [`started_at.not.is.null,status.in.(${FOUGHT_STATUSES.join(',')})`],
  ]);
  expect(filtersFor(from, 'matches', 'limit')).toEqual([[1]]);
  expect(filtersFor(from, 'matches', 'is')).toEqual([['started_at', null]]);
  expect(filtersFor(from, 'matches', 'not')).toEqual([
    ['status', 'in', `(${[...FOUGHT_STATUSES, 'voided'].join(',')})`],
  ]);
  expect(selectArgs(from, 'event_staff_lice_assignments')).toEqual([['id', counted]]);
}

/** The one action `createDraftFromAction` was given. */
const savedAction = () => createDraftFromAction.mock.calls[0]?.[2]?.[0];

beforeEach(() => {
  resetWorld();
  // On Piste 3: two bouts to fight, two voided ones (one ran); on Arène a fought one.
  world.matches = [...world.matches, onPiste('scheduled'), onPiste('scheduled')];
  world.matches.push(onPiste('voided', '2026-03-14T09:00:00Z'), onPiste('voided'));
  world.matches.push(onPiste('completed', '2026-03-14T09:00:00Z', ARENE));
  world.staffLogins = [
    { id: id(700), lice_id: PISTE_3 },
    { id: id(701), lice_id: ARENE },
  ];
  createDraftFromAction.mockResolvedValue(
    savedDraft({ draftType: 'lice_delete', readable: READABLE }),
  );
});

describe('draft_piste_delete saves one draft', () => {
  it('of the piste found by its whole name, with what its delete reaches', async () => {
    const { h, result } = run(' piste 3 ');
    const answer = await result;

    expect(savedAction()).toEqual({
      kind: 'delete_lice',
      liceId: PISTE_3,
      name: 'Piste 3',
      bouts: 2,
      staffLogins: 1,
    });
    expect(answer).toEqual({ draft: READABLE, status: 'ready', ...CONFIRMED });
    expectNoRawIds(answer);
    expect(selectsFor(h.supabase.from, 'lices')).toEqual([EVENT_PISTES_SELECT]);
    expect(filtersFor(h.supabase.from, 'lices', 'eq')).toEqual([['event_id', EVENT]]);
    expect(filtersFor(h.supabase.from, 'event_staff_lice_assignments', 'eq')).toEqual([
      ['lice_id', PISTE_3],
    ]);
    expectReachReads(h.supabase.from);
  });

  it('of a piste with nothing on it', async () => {
    world.matches = [];
    world.staffLogins = [];
    await run('Piste 3').result;
    expect(savedAction()).toMatchObject({ bouts: 0, staffLogins: 0 });
  });
});

describe('draft_piste_delete refuses', () => {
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

  it.each([
    ['running', onPiste('running')],
    ['completed', onPiste('completed', '2026-03-14T09:00:00Z')],
    ['started, yet scheduled', onPiste('scheduled', '2026-03-14T09:00:00Z')],
  ])('a piste with a bout %s, before any draft', async (_case, fought) => {
    world.matches.push(fought);
    const answer = await run('Piste 3').result;
    expect(answer).toEqual({
      refusal:
        'A bout has been fought on the piste Piste 3 at FAL 2026: MyClash never deletes it, ' +
        'because its results name it.',
    });
    expect(createDraftFromAction).not.toHaveBeenCalled();
  });

  it('names no piste whose stored name holds an id', async () => {
    world.lices = [{ id: PISTE_3, event_id: EVENT, name: `Piste ${id(9)}` }];
    world.matches.push(onPiste('running'));
    const answer = await run(`Piste ${id(9)}`).result;
    expect(answer).toEqual({
      refusal:
        'A bout has been fought on this piste at FAL 2026: MyClash never deletes it, because its ' +
        'results name it.',
    });
    expectNoRawIds(answer);
  });
});
