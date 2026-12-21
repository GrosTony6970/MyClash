import { beforeEach, describe, expect, it } from 'vitest';
import { queriedTables } from '../../../common/testing/supabase-chain';
import {
  ANYWAY_ACTION,
  LOCK_ACTION,
  lockCheck,
  LOCKED,
  OPEN,
  PAUL_FIGHTS,
  UNLOCK_ACTION,
} from '../../organizer-ai-assistant/lock-drafts.fixtures';
import {
  JEAN,
  refereeLock,
  refereeTables,
} from '../../organizer-ai-assistant/referee-drafts.fixtures';
import {
  assertOrgRole,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  resetWorld,
  savedDraft,
  sealedIn,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { draftRefereeLock, draftRefereeUnlock } from './referee-lock-drafts';

/**
 * `draft_referee_lock` and `draft_referee_unlock` (slice S8; rulings 1049, 1050, 1063.8). Marie says "send
 * it to them". The tool asks the lock what it would do and saves ONE draft of it; nobody is told before her
 * "yes", nor over an assignment that breaks a rule before her "send anyway".
 */
type Tool = 'lock' | 'unlock';
function run(tool: Tool, sendAnyway?: boolean) {
  const h = harness();
  const result =
    tool === 'lock'
      ? draftRefereeLock({ event: 'fal-2026', sendAnyway }, caller, h.deps)
      : draftRefereeUnlock({ event: 'fal-2026' }, caller, h.deps);
  return { h, result };
}
async function refused(tool: Tool, sendAnyway?: boolean) {
  const { h, result } = run(tool, sendAnyway);
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expect(refereeLock.lock).not.toHaveBeenCalled();
  expect(refereeLock.unlock).not.toHaveBeenCalled();
  expectNoRawIds(answer);
  expect(answer.refusal).not.toContain('@');
  return answer.refusal;
}
const savedAction = () => (createDraftFromAction.mock.calls[0]![2] as object[])[0];

beforeEach(() => {
  resetWorld();
  world.tables = refereeTables(EVENT);
  refereeLock.checkLock.mockResolvedValue(lockCheck());
  refereeLock.checkUnlock.mockResolvedValue(OPEN);
});

describe('draft_referee_lock', () => {
  it('saves one draft: who is told, who is not and why, and the empty places', async () => {
    const readable = [{ kind: 'lock_referee_plan' }];
    createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'referee_lock', readable }));
    const answer = await run('lock').result;
    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [LOCK_ACTION],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({ draft: readable, status: 'ready', ...CONFIRMED });
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    expect(refereeLock.lock).not.toHaveBeenCalled();
  });

  it('refuses over an Impossible assignment, and lists each in the checker’s words', async () => {
    const started = {
      ...PAUL_FIGHTS,
      personId: JEAN,
      role: 'gone',
      progress: 'started' as const,
      reasons: [{ code: 'outside_availability', level: 'impossible', against: null }] as never,
    };
    refereeLock.checkLock.mockResolvedValue(lockCheck({ impossible: [PAUL_FIGHTS, started] }));
    expect(await refused('lock')).toBe(
      'Nothing is locked: 2 assignments break a rule that has no exception. ' +
        'Paul Petit (Déclarant, Longsword Open · Pool 3): fights at the same time (Sabre Open · Pool 1). ' +
        'Jean Martin (Lyon AMHE) (a role with no name, Longsword Open · Pool 3): outside their declared ' +
        'availability. Some of its bouts have started: only the others can change. ' +
        'Change them first, with draft_pool_crew or on the Referees page of MyClash. Or ask the person ' +
        'whether to send anyway: only when they answer yes to that, ask again with `sendAnyway`: true.',
    );
  });

  it('drafts it over exactly those once she answered "send anyway"', async () => {
    refereeLock.checkLock.mockResolvedValue(lockCheck({ impossible: [PAUL_FIGHTS] }));
    await run('lock', true).result;
    expect(savedAction()).toEqual(ANYWAY_ACTION);
  });

  it('refuses "send anyway" with nothing to send over', async () => {
    expect(await refused('lock', true)).toBe(
      'No assignment breaks a rule that has no exception, so there is nothing to send anyway: ask ' +
        'again without `sendAnyway`.',
    );
  });

  it('refuses with nothing to lock, and says when it is locked already', async () => {
    refereeLock.checkLock.mockResolvedValue(lockCheck({ duties: 0, impossible: [PAUL_FIGHTS] }));
    expect(await refused('lock')).toBe(
      'Nothing to lock: nobody has an assignment at this Event yet.',
    );
    refereeLock.checkUnlock.mockResolvedValue(LOCKED);
    expect(await refused('lock')).toBe(
      'Nothing to lock: the referees are locked already, and were told then.',
    );
  });
});

describe('draft_referee_unlock', () => {
  it('saves one draft, with no name in it', async () => {
    refereeLock.checkUnlock.mockResolvedValue(LOCKED);
    await run('unlock').result;
    expect(savedAction()).toEqual(UNLOCK_ACTION);
  });

  it('refuses when the referees are not locked', async () => {
    expect(await refused('unlock')).toBe(
      'Nothing to unlock: the referees are not locked at this Event.',
    );
  });
});

describe.each<Tool>(['lock', 'unlock'])('the gate of the %s', (tool) => {
  it('refuses in maintenance, before any other read', async () => {
    world.readOnly = true;
    const { h, result } = run(tool);
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
  });

  it('refuses a caller who is no admin, before the lock is asked', async () => {
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused(tool)).toBe("Only the organisation's admins can make drafts at FAL 2026.");
    expect(refereeLock.checkLock).not.toHaveBeenCalled();
    expect(refereeLock.checkUnlock).not.toHaveBeenCalled();
  });
});
