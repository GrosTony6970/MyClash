import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { resetHarness, service, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import { JEAN_SHOWN, ACTION, CHECK, tables, poolRead } from './pool-crew.fixtures';
import { checkPoolCrew, resetReferees } from './referee-drafts.fixtures';

/**
 * The save of `set_pool_crew` (slice S8, ruling 1063.5): its shape, its words, and which older draft it
 * replaces. Its Apply is `organizer-ai-assistant.pool-crew.test.ts`'s.
 */
beforeEach(() => {
  resetHarness();
  resetReferees();
  checkPoolCrew.mockResolvedValue(CHECK);
});
afterEach(() => vi.restoreAllMocks());

describe('the save of a draft of the referees of a Pool', () => {
  it('is ready, and words each place, with the reasons a yes goes over', async () => {
    seededWith(tables({ pools: poolRead(null) }), []);
    const draft = await service().createDraftFromAction(EVENT, 'marie', [ACTION], {
      source: 'mcp',
    });
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'set_pool_crew',
        tournament: 'Longsword Open',
        pool: 'Pool 3',
        places: [
          {
            role: 'Déclarant',
            referee: { name: 'Jean Martin', club: 'Lyon AMHE' },
            leaving: [{ name: 'Paul Petit', bouts: 1 }],
            own: [{ bout: 'LSW-P3-M01', keeps: [{ name: 'Paul Petit' }] }],
            nobodyOn: [],
            warnings: [
              {
                code: 'own_pool',
                label: 'Longsword Open · Pool 3',
                words: 'fights in this Pool (Longsword Open · Pool 3)',
              },
            ],
          },
          {
            role: 'Table',
            referee: null,
            leaving: [],
            own: [],
            nobodyOn: 'every bout',
            warnings: [],
          },
        ],
        unchanged: [{ role: 'Assesseur', referee: { name: 'Marc Roux' } }],
      },
    ]);
    expectNoRawIds(draft.readable);
  });

  const [jean, table] = ACTION.places as [object, object];
  it.each<[string, object, string]>([
    ['no place', { ...ACTION, places: [] }, 'changes a place'],
    ['a role twice', { ...ACTION, places: [table, table] }, 'A role is given once'],
    [
      'one person in two places',
      { ...ACTION, places: [jean, { ...table, referee: JEAN_SHOWN }] },
      'Nobody takes two places',
    ],
    [
      'a person by name',
      { ...ACTION, places: [{ ...jean, referee: { personId: 'Jean' } }] },
      'must hold the places',
    ],
    ['a Pool by name', { ...ACTION, poolId: 'Pool 3' }, 'poolId must be an id'],
    ['another field', { ...ACTION, confirm: true }, 'does not know'],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(
      action as Record<string, unknown>,
      tables({ pools: poolRead(null) }),
    );
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

it('a new draft of a Pool supersedes the older one of its own Tournament only', async () => {
  const db = seededWith(tables({ pools: poolRead(null) }), []);
  await service().createDraftFromAction(EVENT, 'marie', [ACTION], { source: 'mcp' });
  const superseded = writesTo(db, DRAFTS).find(({ op }) => op === 'update');
  expect(superseded?.filters).toContainEqual({ method: 'eq', args: ['draft_type', 'pool_crew'] });
  expect(superseded?.filters).toContainEqual({
    method: 'eq',
    args: ['tournament_id', TOURNAMENT_1],
  });
});
