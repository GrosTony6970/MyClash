import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { refereeHasRefereed } from '../referees/off-the-list';
import { refereeBoardLocked } from '../referees/referee-lock';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import { resetHarness, service } from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import {
  ANNA,
  dutiesOutsideDays,
  JEAN,
  LEO,
  MARC,
  onList,
  PAUL,
  qualifications,
  refereeTables,
  resetReferees,
  role,
} from './referee-drafts.fixtures';

/**
 * `update_referees` in the draft engine (slice S8, ruling 1063). Marie's draft puts Anna on the list,
 * back at the table and as an assessor; gives Paul the whole Saturday; takes Marc off; and names Jean,
 * who is as asked. The owners are doubles: who may leave is `qualifications.remove-referee.test.ts`'s.
 */
const WHOLE = { fromMinute: null, toMinute: null };
const MORNING = { date: '2026-03-14', fromMinute: 540, toMinute: 720 };
const ACTION = {
  kind: 'update_referees',
  changes: [
    {
      personId: ANNA,
      name: 'Anna Costa',
      added: true,
      rolesHeld: ['Table'],
      roles: [{ id: 'assessor', name: 'Assesseur' }],
      days: null,
    },
    {
      personId: PAUL,
      name: 'Paul Petit',
      added: false,
      rolesHeld: [],
      roles: [],
      days: {
        ask: [{ date: '2026-03-14' }],
        before: [MORNING],
        after: [{ date: '2026-03-14', ...WHOLE }],
        dutiesOutside: 1,
      },
    },
  ],
  off: [{ personId: MARC, name: 'Marc Roux', duties: 2 }],
  unchanged: [
    { personId: JEAN, name: 'Jean Martin', club: 'Lyon AMHE', roles: ['table'], days: null },
  ],
};
const DATES = {
  events: {
    rows: [
      {
        id: EVENT,
        organization_id: 'org-1',
        name: 'Lyon Open',
        start_date: '2026-03-14',
        end_date: '2026-03-15',
      },
    ],
  },
};
const tables = (over: Record<string, TableSeed> = {}) => ({
  ...DATES,
  ...refereeTables(EVENT, over),
});

function yes(over: Record<string, TableSeed> = {}, action: object = ACTION) {
  const db = seededWith(tables(over), [draftRow('referee_roster', [action])]);
  return { db, apply: () => service().applyDraft(EVENT, 'draft-1', 'marie') };
}
/** Every write of the owner, in order: its name and what it was asked. */
const written = () => {
  const { removeEventReferee, ensureEventReferee, upsert, updateAvailability } = qualifications;
  return Object.entries({ removeEventReferee, ensureEventReferee, upsert, updateAvailability })
    .flatMap(([name, call]) =>
      call.mock.calls.map((args, n) => ({ at: call.mock.invocationCallOrder[n]!, name, args })),
    )
    .sort((a, b) => a.at - b.at)
    .map(({ name, args }) => [name, ...args]);
};

beforeEach(() => {
  resetHarness();
  resetReferees();
  dutiesOutsideDays.mockResolvedValue(new Map([[PAUL, 1]]));
});
afterEach(() => vi.restoreAllMocks());

describe('the save of a referee list draft', () => {
  it('is ready, and words each person, their days and the club of one who shares their name', async () => {
    seededWith(tables(), []);
    const draft = await service().createDraftFromAction(EVENT, 'marie', [ACTION], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'update_referees',
        changes: [
          { name: 'Anna Costa', added: true, rolesHeld: ['Table'], roles: ['Assesseur'] },
          {
            name: 'Paul Petit',
            added: false,
            rolesHeld: [],
            roles: [],
            days: {
              before: [{ date: '2026-03-14', from: '09:00', to: '12:00' }],
              after: [{ date: '2026-03-14' }],
              dutiesOutside: 1,
            },
          },
        ],
        off: [{ name: 'Marc Roux', duties: 2 }],
        unchanged: [{ name: 'Jean Martin', club: 'Lyon AMHE' }],
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  const paul = ACTION.changes[1]!;
  it.each<[string, object, string]>([
    ['nobody', { ...ACTION, changes: [], off: [] }, 'changes somebody'],
    [
      'one person twice',
      { ...ACTION, off: [{ personId: PAUL, name: 'Paul Petit', duties: 0 }] },
      'Nobody is twice',
    ],
    [
      'a person by name',
      { ...ACTION, changes: [{ ...paul, personId: 'Paul' }] },
      'must hold the changes',
    ],
    ['a rating', { ...ACTION, changes: [{ ...paul, rating: 5 }] }, 'must hold the changes'],
    [
      'an hour after midnight',
      {
        ...ACTION,
        changes: [
          {
            ...paul,
            days: { ...paul.days, ask: [{ date: '2026-03-14', fromMinute: 0, toMinute: 1500 }] },
          },
        ],
      },
      'must hold the changes',
    ],
    ['another field', { ...ACTION, note: 'x' }, 'does not know'],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action as Record<string, unknown>, tables());
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

describe('the Apply of a referee list draft, before its claim', () => {
  const changed = { code: 'event_changed', message: EVENT_CHANGED };
  const list = (...ids: string[]) => ({ rows: ids.map((id) => onList(EVENT, id)) });
  const people = (edit: (row: SupabaseRow) => SupabaseRow | null) => {
    const { rows } = refereeTables(EVENT)['persons'] as { rows: SupabaseRow[] };
    return { rows: rows.map(edit).filter((row): row is SupabaseRow => row !== null) };
  };
  const roles = (...more: SupabaseRow[]) => {
    const { rows } = refereeTables(EVENT)['referee_qualifications'] as { rows: SupabaseRow[] };
    return { rows: [...rows, ...more] };
  };

  it('refuses when somebody to take off is on the Event but on no list: there is nobody to take off', async () => {
    const off = [{ personId: ANNA, name: 'Anna Costa', duties: 0 }];
    const { apply } = yes({}, { ...ACTION, changes: [], off, unchanged: [] });
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED },
    });
    expect(written()).toEqual([]);
  });

  it.each<[string, Record<string, TableSeed>]>([
    ['somebody was put on the list by hand', { event_referees: list(PAUL, MARC, JEAN, ANNA) }],
    ['whoever was to leave has left', { event_referees: list(PAUL, JEAN) }],
    [
      'somebody left the Event',
      { persons: people((row) => (row['global_person_id'] === ANNA ? null : row)) },
    ],
    [
      'somebody is renamed',
      {
        persons: people((row) =>
          row['global_person_id'] === ANNA ? { ...row, family_name: 'Costa-Vidal' } : row,
        ),
      },
    ],
    [
      'another person of the Event has a name of the draft now',
      {
        persons: people((row) =>
          row['given_name'] === 'Nina' ? { ...row, given_name: 'Marc', family_name: 'Roux' } : row,
        ),
      },
    ],
    [
      'the role was given by hand',
      { referee_qualifications: roles(role(EVENT, ANNA, 'assessor')) },
    ],
    ['another role was given', { referee_qualifications: roles(role(EVENT, ANNA, 'director')) }],
    ['the days are others already', { event_referee_days: { rows: [] } }],
    [
      'somebody who was as asked is not any more',
      {
        referee_qualifications: {
          rows: [role(EVENT, PAUL, 'director'), role(EVENT, ANNA, 'table')],
        },
      },
    ],
  ])('refuses when %s, and writes nothing', async (_what, over) => {
    const { db, apply } = yes(over);
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(written()).toEqual([]);
  });

  it.each<[string, () => void]>([
    [
      'whoever leaves has another assignment',
      () => qualifications.checkRemoveReferee.mockResolvedValue({ duties: 3 }),
    ],
    [
      'the new days leave another number outside',
      () => dutiesOutsideDays.mockResolvedValue(new Map()),
    ],
    [
      'the role is hidden at the Event now',
      () => qualifications.listEventSkills.mockResolvedValue([{ id: 'table', name: 'Table' }]),
    ],
  ])('refuses when %s', async (_what, since) => {
    since();
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
  });

  it.each([
    [
      'referee_has_refereed',
      refereeHasRefereed(),
      'They have refereed a bout that has started, so they stay on the referee list: Marc Roux. Take ' +
        'them off the bouts to come instead, on the Referees page of MyClash.',
    ],
    [
      'referee_board_locked',
      refereeBoardLocked(),
      'The referees are locked, and they have assignments: Marc Roux. Unlock the referees first, with draft_referee_unlock or in MyClash.',
    ],
  ])('refuses with %s in our words, by name and with no id', async (code, cause, message) => {
    qualifications.checkRemoveReferee.mockRejectedValue(cause);
    const { db, apply } = yes();
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;
    expect(refused).toBeInstanceOf(ConflictException);
    expect(refused.getResponse()).toEqual({ code, message });
    expect(db.writes).toEqual([]);
    expect(written()).toEqual([]);
  });

  it('lets a fault of the owner through', async () => {
    const cause = new OwnWordsError('the read of matches: connection_failure');
    qualifications.checkRemoveReferee.mockRejectedValue(cause);
    await expect(yes().apply()).rejects.toBe(cause);
  });

  it.each(['event_referees', 'persons', 'referee_qualifications'])(
    'a failed read of %s is a fault, and nothing is written',
    async (table) => {
      quietFailedCalls();
      const { db, apply } = yes({
        [table]: { data: null, error: { message: 'x', code: '08006' } },
      });
      await expect(apply()).rejects.toThrow(`the read of ${table}: connection_failure (08006)`);
      expect(db.writes).toEqual([]);
    },
  );
});

describe('the Apply of a referee list draft', () => {
  it('writes each person through the owner, whoever leaves first, and answers by name', async () => {
    const { db, apply } = yes();
    const { report } = await apply();
    expect(written()).toEqual([
      ['removeEventReferee', EVENT, MARC, 'marie'],
      ['ensureEventReferee', EVENT, ANNA, 'marie'],
      // The role they have already is not written again: that would clear its rating.
      ['upsert', EVENT, ANNA, 'assessor', null],
      ['updateAvailability', EVENT, PAUL, { days: [{ date: '2026-03-14' }] }, 'marie'],
    ]);
    expect(report).toEqual({
      done: ['Marc Roux', 'Anna Costa', 'Paul Petit'],
      skipped: [{ name: 'Jean Martin', club: 'Lyon AMHE', reason: 'already_as_asked' }],
      notSaved: [],
    });
    expectNoRawIds(report);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
    // The Event's own rows, each table by the Event.
    expect(new Set(selectsFor(db.from, 'event_referees'))).toEqual(
      new Set(['person_id, global_persons ( given_name, family_name, clubs ( name ) )']),
    );
    expect(filtersFor(db.from, 'event_referees', 'eq')[0]).toEqual(['event_id', EVENT]);
    expect(new Set(selectsFor(db.from, 'persons'))).toEqual(
      new Set(['id, global_person_id, given_name, family_name, clubs ( name )']),
    );
    expect(filtersFor(db.from, 'persons', 'in')[0]).toEqual(['event_id', [EVENT]]);
    expect(new Set(selectsFor(db.from, 'referee_qualifications'))).toEqual(
      new Set(['id, person_id, role']),
    );
    expect(filtersFor(db.from, 'referee_qualifications', 'eq')[0]).toEqual(['active', true]);
    expect(dutiesOutsideDays).toHaveBeenCalledWith(
      EVENT,
      new Map([[PAUL, [{ date: '2026-03-14', ...WHOLE }]]]),
    );
  });

  it('one person who fails is named, and the next one goes on', async () => {
    const logged = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    qualifications.upsert.mockRejectedValue(new NotFoundException(`Skill ${ANNA} not found`));
    const { report } = await yes().apply();
    expect(report).toMatchObject({ done: ['Marc Roux', 'Paul Petit'], notSaved: ['Anna Costa'] });
    expect(logged).toHaveBeenCalledWith(
      expect.stringMatching(/^person 2 of the referee list draft/),
    );
    expect(JSON.stringify(logged.mock.calls)).not.toContain('Costa');
  });

  it('closes the draft when somebody referees a bout between the two checks', async () => {
    qualifications.checkRemoveReferee
      .mockResolvedValueOnce({ duties: 2 })
      .mockRejectedValue(refereeHasRefereed());
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({
      response: { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    });
    expect(written()).toEqual([]);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied' },
      { status: 'failed' },
    ]);
  });

  it('gives the hours of a day as they were asked', async () => {
    const days = {
      ask: [{ date: '2026-03-15', fromMinute: 0, toMinute: 960 }],
      before: [],
      after: [{ date: '2026-03-15', fromMinute: 0, toMinute: 960 }],
      dutiesOutside: 0,
    };
    const leo = { personId: LEO, name: 'Léo Blanc', added: true, rolesHeld: [], roles: [], days };
    await yes({}, { ...ACTION, changes: [leo], off: [], unchanged: [] }).apply();
    expect(written()).toEqual([
      ['ensureEventReferee', EVENT, LEO, 'marie'],
      ['updateAvailability', EVENT, LEO, { days: days.ask }, 'marie'],
    ]);
  });
});
