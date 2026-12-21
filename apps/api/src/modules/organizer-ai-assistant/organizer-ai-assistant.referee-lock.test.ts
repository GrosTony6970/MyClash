import { ConflictException } from '@nestjs/common';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { writesTo } from '../../common/testing/supabase-chain';
import { expectNoRawIds } from '../mcp/tools/no-raw-ids.test-helper';
import { EVENT_CHANGED, EVENT_CHANGED_IN_APPLY } from './event-actions';
import {
  ANYWAY_ACTION,
  LOCK_ACTION,
  lockCheck,
  LOCKED,
  OPEN,
  PAUL_FIGHTS,
  UNLOCK_ACTION,
} from './lock-drafts.fixtures';
import { resetHarness, service } from './organizer-ai-assistant.harness';
import {
  DRAFTS,
  draftRow,
  EVENT,
  savedErrors,
  seededWith,
} from './organizer-ai-assistant.row-drafts.fixtures';
import { refereeLock, refereeTables, resetReferees } from './referee-drafts.fixtures';

/**
 * `lock_referee_plan` and `unlock_referee_plan` in the draft engine (slice S8, ruling 1063.8). The lock's
 * owner is a double: whom it tells is `referee-lock.service.test.ts`'s, and what it says before
 * `referee-lock.check.test.ts`'s.
 */
const changed = { code: 'event_changed', message: EVENT_CHANGED };
const changedInApply = { code: 'event_changed', message: EVENT_CHANGED_IN_APPLY };
const PAUL_SENT = lockCheck({ impossible: [PAUL_FIGHTS] });

function yes(type: string, action: object) {
  const db = seededWith(refereeTables(EVENT), [draftRow(type, [action])]);
  return { db, apply: () => service().applyDraft(EVENT, 'draft-1', 'marie') };
}
const lock = (action: object = LOCK_ACTION) => yes('referee_lock', action);

beforeEach(() => {
  resetHarness();
  resetReferees();
  refereeLock.checkLock.mockResolvedValue(lockCheck());
  refereeLock.checkUnlock.mockResolvedValue(LOCKED);
  refereeLock.lock.mockResolvedValue({ confirmed: 9, notificationsScheduled: 3, notTold: 0 });
  refereeLock.unlock.mockResolvedValue({ reopened: 9 });
});
afterEach(() => vi.restoreAllMocks());

describe('the save of a lock of the referees', () => {
  const save = async (action: Record<string, unknown>) => {
    seededWith(refereeTables(EVENT), []);
    return service().createDraftFromAction(EVENT, 'marie', [action], { source: 'mcp' });
  };

  it('is ready, and words who is told, who is not and why, and what is sent anyway', async () => {
    const draft = await save(ANYWAY_ACTION);
    expect(draft.status).toBe('ready');
    expect(draft.readable).toEqual([
      {
        kind: 'lock_referee_plan',
        duties: 6,
        referees: 5,
        told: [{ name: 'Jean Martin', club: 'Lyon AMHE' }, { name: 'Paul Petit' }],
        notTold: [
          { name: 'Anna Costa', why: 'no_account' },
          { name: 'Léo Blanc', why: 'not_public' },
          { name: 'Marc Roux', why: 'nothing_to_come' },
        ],
        dutiesNotPublic: 1,
        emptyPlaces: 3,
        impossible: [
          {
            name: 'Paul Petit',
            unit: 'Longsword Open · Pool 3',
            role: 'Déclarant',
            started: false,
            reasons: [
              {
                code: 'fights_overlap',
                label: 'Sabre Open · Pool 1',
                words: 'fights at the same time (Sabre Open · Pool 1)',
              },
            ],
          },
        ],
      },
    ]);
    expectNoRawIds(draft.readable);
    expect(JSON.stringify(draft.readable)).not.toContain('the-key');
  });

  it('an unlock is ready too, and names nobody', async () => {
    const draft = await save(UNLOCK_ACTION);
    expect(draft).toMatchObject({ status: 'ready', readable: [UNLOCK_ACTION] });
  });

  const paul = ANYWAY_ACTION.impossible[0]!;
  it.each<[string, object, string]>([
    ['no assignment', { ...LOCK_ACTION, duties: 0 }, 'must hold the duties'],
    [
      'an Impossible one with no key',
      { ...LOCK_ACTION, impossible: [{ ...paul, key: '' }] },
      'must hold the impossible',
    ],
    [
      'one with no reason',
      { ...LOCK_ACTION, impossible: [{ ...paul, reasons: [] }] },
      'must hold the impossible',
    ],
    [
      'a reason nobody knows',
      { ...LOCK_ACTION, notTold: [{ ...paul, why: 'asleep' }] },
      'must hold the notTold',
    ],
    ['another field', { ...LOCK_ACTION, confirmedDuties: ['x'] }, 'does not know'],
    ['a name in an unlock', { ...UNLOCK_ACTION, told: ['Paul'] }, 'does not know'],
  ])('refuses %s: saved failed, never ready', async (_case, action, words) => {
    const errors = await savedErrors(action as Record<string, unknown>, refereeTables(EVENT));
    expect(errors.join('; ')).toContain(words);
    expectNoRawIds(errors);
  });
});

describe('the Apply of a lock of the referees', () => {
  it('locks, and says how many could not be told', async () => {
    refereeLock.lock.mockResolvedValue({ confirmed: 9, notificationsScheduled: 1, notTold: 2 });
    const { db, apply } = lock();
    const { report } = await apply();
    expect(refereeLock.lock.mock.calls).toEqual([[EVENT, []]]);
    expect(refereeLock.checkLock).toHaveBeenCalledTimes(2);
    expect(report).toEqual({ done: [], skipped: [], notSaved: [], lock: { notTold: 2 } });
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([{ status: 'applied' }]);
  });

  it('sends over exactly the Impossible assignments shown, by their keys', async () => {
    refereeLock.checkLock.mockResolvedValue(PAUL_SENT);
    await lock(ANYWAY_ACTION).apply();
    expect(refereeLock.lock.mock.calls).toEqual([[EVENT, ['the-key-of-paul']]]);
  });

  const another = { ...PAUL_FIGHTS, key: 'another-key' };
  const teaches = { code: 'teaches_overlap', level: 'impossible', against: null } as never;
  it.each<[string, object, object]>([
    ['one more is Impossible now', ANYWAY_ACTION, { impossible: [PAUL_FIGHTS, another] }],
    ['it is another one', ANYWAY_ACTION, { impossible: [another] }],
    [
      'it has one reason more',
      ANYWAY_ACTION,
      { impossible: [{ ...PAUL_FIGHTS, reasons: [...PAUL_FIGHTS.reasons, teaches] }] },
    ],
    ['none is any more', ANYWAY_ACTION, {}],
    ['one is, and none was shown', LOCK_ACTION, { impossible: [PAUL_FIGHTS] }],
    ['as many other assignments stand', LOCK_ACTION, { dutiesKey: 'others' }],
    ['a place was filled', LOCK_ACTION, { emptyPlaces: 2 }],
    [
      'somebody has an account now',
      LOCK_ACTION,
      { people: lockCheck().people.map(({ personId }) => ({ personId, told: true })) },
    ],
    ['the referees were locked by hand', LOCK_ACTION, { duties: 0, people: [] }],
  ])('refuses when %s, and nobody is told', async (_what, action, over) => {
    refereeLock.checkLock.mockResolvedValue(lockCheck(over));
    const { db, apply } = lock(action);
    await expect(apply()).rejects.toMatchObject({ response: changed });
    expect(refereeLock.lock).not.toHaveBeenCalled();
    expect(db.writes).toEqual([]);
  });

  it('closes the draft when a new one came since the last check, in our words', async () => {
    refereeLock.lock.mockRejectedValue(
      new ConflictException({ code: 'referee_lock_impossible', message: 'x', conflicts: [] }),
    );
    const { db, apply } = lock();
    await expect(apply()).rejects.toMatchObject({ response: changedInApply });
    expect(writesTo(db, DRAFTS).map((write) => write.row)).toMatchObject([
      { status: 'applied' },
      { status: 'failed' },
    ]);
  });

  it('closes it when a lock by hand landed since: that one told them', async () => {
    refereeLock.lock.mockResolvedValue({ confirmed: 0, notificationsScheduled: 0, notTold: 0 });
    await expect(lock().apply()).rejects.toMatchObject({ response: changedInApply });
  });

  it('a fault of the lock is a fault', async () => {
    refereeLock.lock.mockRejectedValue(new OwnWordsError('the queue is away'));
    await expect(lock().apply()).rejects.toThrow('the queue is away');
  });
});

describe('the Apply of an unlock', () => {
  const unlock = () => yes('referee_unlock', UNLOCK_ACTION);

  it('unlocks, and reports nothing', async () => {
    const applied = await unlock().apply();
    expect(refereeLock.unlock.mock.calls).toEqual([[EVENT]]);
    expect(applied).not.toHaveProperty('report');
  });

  it.each<[string, object]>([
    ['the referees are open already', OPEN],
    ['more is locked', { ...LOCKED, duties: 7 }],
  ])('refuses when %s', async (_what, now) => {
    refereeLock.checkUnlock.mockResolvedValue(now);
    await expect(unlock().apply()).rejects.toMatchObject({ response: changed });
    expect(refereeLock.unlock).not.toHaveBeenCalled();
  });

  it('closes the draft when they were unlocked by hand since the last check', async () => {
    refereeLock.unlock.mockResolvedValue({ reopened: 0 });
    await expect(unlock().apply()).rejects.toMatchObject({ response: changedInApply });
  });
});
