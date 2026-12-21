import { BadRequestException, ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import {
  filtersFor,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import type { PoolCrewCheck } from '../referees/pool-crew-check';
import { refereeNoPlace, refereePoolChanged } from '../referees/referee-role-writes';
import { refereeBoardLocked } from '../referees/referee-lock';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  MATCH_1,
  MATCH_2,
  POOL_1,
  refereeBoard,
  resetHarness,
  TOURNAMENT_9,
} from './organizer-ai-assistant.harness';
import { tournament } from './organizer-ai-assistant.registrations.fixtures';
import { DRAFTS, EVENT } from './organizer-ai-assistant.row-drafts.fixtures';
import { checkPoolCrew, JEAN, MARC, PAUL, resetReferees } from './referee-drafts.fixtures';
import {
  ASSESSOR,
  MARC_SHOWN,
  ACTION,
  reason,
  place,
  JEAN_DIRECTS,
  NO_TABLE,
  MARC_ASSESSES,
  CHECK,
  with_,
  pool,
  poolRead,
  yes,
  written,
  directs,
  noTable,
} from './pool-crew.fixtures';

/**
 * `set_pool_crew` in the draft engine (slice S8, ruling 1063.5). Marie's draft makes Jean the director of
 * Pool 3 in place of Paul, but for the bout he fights, and leaves the table with nobody; Marc is an
 * assessor already. The referee board is a double: what it answers is
 * `assignment-board.pool-crew.test.ts`'s.
 */
beforeEach(() => {
  resetHarness();
  resetReferees();
  checkPoolCrew.mockResolvedValue(CHECK);
});
afterEach(() => vi.restoreAllMocks());

describe('the Apply of a draft of the referees of a Pool, before its claim', () => {
  const changed = { code: 'event_changed', message: EVENT_CHANGED };

  it.each<[string, Record<string, TableSeed>]>([
    ['the Tournament is gone', { tournaments: { rows: [] } }],
    ['the Tournament is renamed', { tournaments: { rows: [tournament({ name: 'Sabre Open' })] } }],
    ['the Tournament is over', { tournaments: { rows: [tournament({ status: 'completed' })] } }],
    ['the Pool is gone', { pools: poolRead(null) }],
    ['the Pool is renamed', { pools: poolRead(pool({ name: 'Gold' })) }],
    [
      'the Pool is another Tournament’s',
      { pools: poolRead(pool({ phases: { tournament_id: TOURNAMENT_9, tournaments: null } })) },
    ],
  ])('refuses when %s, and writes nothing', async (_what, over) => {
    const { db, apply } = yes(over);
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(written()).toEqual([]);
  });

  it.each<[string, PoolCrewCheck]>([
    [
      'somebody else would go',
      with_({ ...JEAN_DIRECTS, leaving: [{ personId: MARC, bouts: 1 }] }, NO_TABLE, MARC_ASSESSES),
    ],
    [
      'another bout is left out',
      with_(
        { ...JEAN_DIRECTS, own: [{ matchId: MATCH_2, keeps: [PAUL] }] },
        NO_TABLE,
        MARC_ASSESSES,
      ),
    ],
    [
      'somebody has the table now',
      with_(JEAN_DIRECTS, { ...NO_TABLE, leaving: [{ personId: PAUL, bouts: 2 }] }, MARC_ASSESSES),
    ],
    [
      'a reason is another one',
      with_(
        { ...JEAN_DIRECTS, verdict: reason('rest', 'discouraged') as never },
        NO_TABLE,
        MARC_ASSESSES,
      ),
    ],
    [
      'a reason has gone',
      with_(
        { ...JEAN_DIRECTS, verdict: { level: 'fine', reasons: [] } as never },
        NO_TABLE,
        MARC_ASSESSES,
      ),
    ],
    [
      'a place that was so is not any more',
      with_(JEAN_DIRECTS, NO_TABLE, { ...MARC_ASSESSES, unchanged: false }),
    ],
    [
      'he fights at that time',
      with_(
        { ...JEAN_DIRECTS, verdict: reason('fights_overlap', 'impossible') as never },
        NO_TABLE,
        MARC_ASSESSES,
      ),
    ],
    ['a bout of the Pool has started', { ...CHECK, started: true }],
    ['two of its places are one now', { ...CHECK, onePlace: [['director', 'table']] }],
    ['a team of the Pool cannot be checked any more', { ...CHECK, uncheckedFighters: true }],
  ])('refuses when %s', async (_what, check) => {
    checkPoolCrew.mockResolvedValue(check);
    const { db, apply } = yes();
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(db.writes).toEqual([]);
    expect(written()).toEqual([]);
  });

  it.each<[string, Error]>([
    [
      'a referee has left the list, or lost the role',
      new BadRequestException('Selected referee is not on the roster'),
    ],
    ['a place was taken out in Staffing', refereeNoPlace()],
  ])('refuses when %s: the board’s own refusal', async (_what, cause) => {
    checkPoolCrew.mockRejectedValue(cause);
    await expect(yes().apply()).rejects.toMatchObject({ response: changed });
    expect(written()).toEqual([]);
  });

  it('refuses with the lock in its own words', async () => {
    checkPoolCrew.mockResolvedValue({ ...CHECK, locked: true });
    const { db, apply } = yes();
    const refused = (await apply().catch((e: unknown) => e)) as ConflictException;
    expect(refused.getResponse()).toEqual({
      code: 'referee_board_locked',
      message:
        'Referee assignments are locked at this Event. Unlock them first, with draft_referee_unlock or in MyClash.',
    });
    expect(db.writes).toEqual([]);
  });

  it('asks the board what the draft asked, the places that were so already last', async () => {
    const { db, apply } = yes();
    await apply();
    const places = [
      { role: 'director', personId: JEAN },
      { role: 'table', personId: null },
      { role: 'assessor', personId: MARC },
    ];
    // Before the claim, and again at the write.
    expect(checkPoolCrew.mock.calls).toEqual(Array(2).fill([EVENT, POOL_1, places]));
    expect(selectsFor(db.from, 'pools')).toContain('id, name, phases!inner(tournament_id)');
    expect(filtersFor(db.from, 'pools', 'eq')).toContainEqual(['id', POOL_1]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toContainEqual(['event_id', EVENT]);
    expect(filtersFor(db.from, 'matches', 'in')).toContainEqual(['id', [MATCH_1, MATCH_2]]);
  });

  it('a failed read of the Pool is a fault', async () => {
    quietFailedCalls();
    const fault = { data: null, error: { message: 'x', code: '08006' } };
    await expect(yes({ pools: fault }).apply()).rejects.toThrow(
      'the read of pools: connection_failure (08006)',
    );
  });
});

describe('the Apply of a draft of the referees of a Pool', () => {
  it('writes place by place, going over the reasons shown and no other', async () => {
    const { db, apply } = yes();
    const { report } = await apply();
    expect(written()).toEqual([
      [EVENT, directs],
      [EVENT, noTable],
    ]);
    expect(report).toEqual({
      done: [],
      skipped: [],
      notSaved: [],
      crew: {
        set: [
          { role: 'Déclarant', referee: { name: 'Jean Martin', club: 'Lyon AMHE' } },
          { role: 'Table', referee: null },
        ],
        notSet: [],
      },
    });
    expectNoRawIds(report);
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
  });

  it.each<[string, unknown, object]>([
    ['the board was locked since', refereeBoardLocked(), { code: 'referee_board_locked' }],
    ['a bout moved under it', refereePoolChanged(), { code: 'referee_pool_changed' }],
    [
      'a new reason came',
      new ConflictException({ code: 'referee_needs_confirmation', message: `x ${JEAN}` }),
      { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    ],
    [
      'he fights at that time now',
      new ConflictException({ code: 'referee_impossible', message: `x ${JEAN}` }),
      { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    ],
    [
      'he has left the list',
      new BadRequestException('not on this event roster'),
      { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    ],
    [
      'the Pool is gone',
      new NotFoundException(`Pool ${POOL_1} not found`),
      { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY },
    ],
  ])(
    'the first place refused, when %s: nothing was written, and the draft closes',
    async (_what, cause, response) => {
      refereeBoard.setPoolRole.mockRejectedValueOnce(cause);
      const { db, apply } = yes();
      await expect(apply()).rejects.toMatchObject({ response });
      expect(written()).toHaveLength(1);
      expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
        { status: 'applied' },
        { status: 'failed' },
      ]);
    },
  );

  it.each<[string, unknown]>([
    ['a refusal', refereePoolChanged()],
    ['a fault', new OwnWordsError('the call of write_referee_role: connection_failure')],
  ])(
    'a later place stopped by %s: says which stand and which do not, and stops',
    async (_what, cause) => {
      const logged = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      refereeBoard.setPoolRole.mockResolvedValueOnce(undefined).mockRejectedValue(cause);
      const marc = { ...ACTION.places[1]!, role: ASSESSOR, referee: MARC_SHOWN, nobodyOn: [] };
      checkPoolCrew.mockResolvedValue(with_(JEAN_DIRECTS, NO_TABLE, place('assessor', MARC)));
      const action = { ...ACTION, places: [...ACTION.places, marc], unchanged: [] };
      const { report } = await yes({}, action).apply();
      expect(written()).toHaveLength(2);
      expect(report?.crew).toEqual({
        set: [{ role: 'Déclarant', referee: { name: 'Jean Martin', club: 'Lyon AMHE' } }],
        notSet: [
          { role: 'Table', referee: null },
          { role: 'Assesseur', referee: { name: 'Marc Roux' } },
        ],
      });
      expect(logged).toHaveBeenCalledWith(
        expect.stringMatching(/^place 2 of the Pool referees draft/),
      );
      expect(JSON.stringify(logged.mock.calls)).not.toMatch(/Martin|Roux/);
    },
  );
});
