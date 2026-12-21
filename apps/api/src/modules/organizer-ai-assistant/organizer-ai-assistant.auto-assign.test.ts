import type { ConflictException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type SupabaseRow,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { refereeBoardLocked } from '../referees/referee-lock';
import { refereePlanChanged } from '../referees/referee-role-writes';
import { autoAssignAction, checkOf, planOf } from './auto-assign.fixtures';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import { MATCH_1, MATCH_2, resetHarness, service } from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import { bout } from './pool-crew.fixtures';
import {
  applyPreview,
  checkAutoAssign,
  refereeTables,
  resetReferees,
} from './referee-drafts.fixtures';

/**
 * `auto_assign_referees` in the draft engine (slice S8, ruling 1063.7): the plan shown is the plan
 * written, or nothing is. The board is a double: what it plans is `assignment-board.auto-assign.test.ts`'s,
 * and that another plan writes nothing `assignment-board.apply-plan.test.ts`'s.
 */
const CODES = ['LSW-P3-M01', 'LSW-P3-M02'];
const ACTION = autoAssignAction(CODES);
const CHECK = checkOf([MATCH_1, MATCH_2]);
const tables = (over: Record<string, TableSeed> = {}) => ({
  matches: { rows: [bout(MATCH_1, 'M01'), bout(MATCH_2, 'M02')] },
  ...refereeTables(EVENT),
  events: {
    rows: [
      { id: EVENT, organization_id: 'org-1', name: 'Lyon Open', timezone: 'America/New_York' },
    ],
  },
  ...over,
});
const renamed = (rows: SupabaseRow[]) =>
  rows.map((row) =>
    (row['global_persons'] as SupabaseRow)['given_name'] === 'Marc'
      ? { ...row, global_persons: { given_name: 'Marco', family_name: 'Roux', clubs: null } }
      : row,
  );

function yes(over: Record<string, TableSeed> = {}) {
  const db = seededWith(tables(over), [draftRow('referee_auto_assign', [ACTION])]);
  return { db, apply: () => service().applyDraft(EVENT, 'draft-1', 'marie') };
}

beforeEach(() => {
  resetHarness();
  resetReferees();
  checkAutoAssign.mockResolvedValue(CHECK);
});
afterEach(() => vi.restoreAllMocks());

describe('the save of a plan of auto-assign', () => {
  const save = async () => {
    const db = seededWith(tables(), []);
    const draft = await service().createDraftFromAction(EVENT, 'marie', [ACTION], {
      source: 'mcp',
    });
    return { db, draft };
  };

  it('is ready, and words each place that changes or stays empty, and what is left alone', async () => {
    const { db, draft } = await save();
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'auto_assign_referees',
        timezone: 'America/New_York',
        units: [
          {
            unit: 'Longsword Open · Pool 1',
            start: '2026-03-14T08:00:00.000Z',
            places: [
              {
                roles: ['Déclarant', 'Assesseur'],
                takes: [
                  { name: 'Jean Martin', club: 'Lyon AMHE', role: 'Assesseur', bouts: CODES },
                ],
                leaves: [],
              },
            ],
          },
          {
            unit: 'Longsword Open · Pool 3',
            start: '2026-03-14T09:30:00.000Z',
            uncheckedFighters: true,
            places: [
              {
                roles: ['Déclarant'],
                takes: [{ name: 'Marc Roux' }],
                leaves: [{ name: 'Paul Petit' }],
              },
              {
                roles: ['Table'],
                takes: [],
                leaves: [],
                empty: { bouts: 'some', reasons: [] },
              },
            ],
          },
          {
            unit: 'Longsword Open · Final',
            start: null,
            places: [
              {
                place: 'Centre',
                roles: ['Déclarant'],
                takes: [],
                leaves: [],
                empty: {
                  bouts: 'all',
                  reasons: [
                    {
                      code: 'no_qualified_users',
                      words: 'No one with this qualification is registered.',
                    },
                    { code: 'rest', words: 'Needs rest after another duty' },
                  ],
                },
              },
            ],
          },
        ],
        unitsAsTheyAre: 1,
        keptByHand: 3,
        startedUnits: 2,
      },
    ]);
    expectNoRawIds(draft.readable);
    expect(selectsFor(db.from, 'events')).toContain('timezone');
    // Pool 3 holds a team that cannot be checked: the notice stands in the history too.
    expect(draft.uncheckedFighters).toBe(true);
  });

  it('replaces the older plan of the Event, whatever its Tournaments', async () => {
    const { db } = await save();
    const superseded = writesTo(db, DRAFTS).find(({ op }) => op === 'update');
    expect(superseded?.filters.filter(({ method }) => method === 'eq')).toEqual([
      { method: 'eq', args: ['event_id', EVENT] },
      { method: 'eq', args: ['actor_user_id', 'marie'] },
      { method: 'eq', args: ['source', 'mcp'] },
      { method: 'eq', args: ['draft_type', 'referee_auto_assign'] },
    ]);
  });

  const quiet = ACTION.units[2]!;
  it.each<[string, object, string]>([
    ['nobody who comes or goes', { ...ACTION, units: [quiet] }, 'changes a place'],
    ['501 places', { ...ACTION, units: Array(501).fill(ACTION.units[0]) }, 'At most 500 places'],
    ['no key', { ...ACTION, planKey: '' }, 'must hold the planKey'],
    ['a name of a person', { ...ACTION, units: [{ ...quiet, unit: null }] }, 'must hold the units'],
    ['another field', { ...ACTION, confirm: true }, 'does not know'],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action as Record<string, unknown>, tables());
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

describe('the Apply of a plan of auto-assign', () => {
  const changed = { code: 'event_changed', message: EVENT_CHANGED };

  it('writes the plan by its key, once it is the same whole', async () => {
    const { db, apply } = yes();
    const applied = await apply();
    expect(applyPreview.mock.calls).toEqual([[EVENT, { planKey: 'a-key' }]]);
    // Before the claim, and again at the write.
    expect(checkAutoAssign.mock.calls).toEqual([[EVENT], [EVENT]]);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
    expect(filtersFor(db.from, 'matches', 'in')).toContainEqual(['id', [MATCH_1, MATCH_2]]);
    // Nothing to report: the plan stands whole.
    expect(applied).not.toHaveProperty('report');
  });

  it.each<[string, object]>([
    ['the plan is another one', { planKey: 'another' }],
    [
      'a reason is another one',
      {
        plan: {
          ...CHECK.plan,
          units: CHECK.plan.units.map((unit) => ({
            ...unit,
            places: unit.places.map((place) =>
              place.empty ? { ...place, empty: ['cap'] } : place,
            ),
          })),
        },
      },
    ],
    ['somebody was put by hand', { plan: { ...CHECK.plan, keptByHand: 4 } }],
    ['a Pool has started', { plan: { ...CHECK.plan, startedUnits: 3 } }],
    ['nothing would change any more', { changes: false }],
  ])('refuses when %s, and writes nothing', async (_what, over) => {
    checkAutoAssign.mockResolvedValue({ ...CHECK, ...over });
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(applyPreview).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it('refuses when a referee of it is renamed, or a bout has another code', async () => {
    const list = refereeTables(EVENT)['event_referees'] as { rows: SupabaseRow[] };
    const people = yes({ event_referees: { rows: renamed(list.rows) } });
    await expect(people.apply()).rejects.toMatchObject({ response: changed });
    const bouts = yes({ matches: { rows: [bout(MATCH_1, 'M01'), bout(MATCH_2, 'M09')] } });
    await expect(bouts.apply()).rejects.toMatchObject({ response: changed });
    expect(applyPreview).not.toHaveBeenCalled();
  });

  it('refuses with the lock in its own words', async () => {
    checkAutoAssign.mockResolvedValue({ ...CHECK, locked: true });
    const refused = (await yes()
      .apply()
      .catch((e: unknown) => e)) as ConflictException;
    expect(refused.getResponse()).toEqual({
      code: 'referee_board_locked',
      message:
        'Referee assignments are locked at this Event. Unlock them first, with draft_referee_unlock or in MyClash.',
    });
  });

  it.each<[string, unknown, object]>([
    [
      'the plan moved since the last check',
      refereePlanChanged(),
      { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    ],
    ['the board was locked since', refereeBoardLocked(), { code: 'referee_board_locked' }],
  ])('closes the draft when %s: nothing was written', async (_what, cause, response) => {
    applyPreview.mockRejectedValue(cause);
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response });
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied' },
      { status: 'failed' },
    ]);
  });
});

it('the plan of the fixture has a unit that stays as it is, which is counted and not said', () => {
  expect(planOf([]).units).toHaveLength(4);
  expect(ACTION.units).toHaveLength(3);
});
