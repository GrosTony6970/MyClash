import { beforeEach, describe, expect, it } from 'vitest';
import { queriedTables } from '../../../common/testing/supabase-chain';
import { autoAssignFaults } from '../../organizer-ai-assistant/auto-assign-draft';
import {
  autoAssignAction,
  checkOf,
  planOf,
} from '../../organizer-ai-assistant/auto-assign.fixtures';
import {
  checkAutoAssign,
  refereeTables,
} from '../../organizer-ai-assistant/referee-drafts.fixtures';
import { draftAutoAssignReferees } from './auto-assign-draft';
import {
  assertOrgRole,
  bout,
  caller,
  CONFIRMED,
  createDraftFromAction,
  EVENT,
  forbidden,
  harness,
  M04,
  M05,
  resetWorld,
  savedDraft,
  sealedIn,
  world,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * `draft_auto_assign_referees` (slice S8; rulings 1049, 1050, 1063.7). Marie tells Claude "fill the
 * referees". The tool asks the referee board for its plan, saves ONE draft of it, and nobody is on a Pool
 * before her "yes".
 */
function run() {
  const h = harness();
  return { h, result: draftAutoAssignReferees({ event: 'fal-2026' }, caller, h.deps) };
}
async function refused() {
  const { h, result } = run();
  const answer = (await result) as { refusal: string };
  expect(createDraftFromAction).not.toHaveBeenCalled();
  expect(h.supabase.writes).toEqual([]);
  expectNoRawIds(answer);
  return answer.refusal;
}

beforeEach(() => {
  resetWorld();
  world.matches = [M04, M05].map((match, n) =>
    bout({
      id: match,
      match_number_label: `M0${n + 4}`,
      phases: {
        config_json: {},
        tournaments: { weapon: 'longsword', name: 'Longsword Open', event_id: EVENT },
      },
    }),
  );
  world.tables = refereeTables(EVENT);
  checkAutoAssign.mockResolvedValue(checkOf([M04, M05]));
});

describe('draft_auto_assign_referees', () => {
  it('saves one draft of the plan, by start, with only what changes or stays empty', async () => {
    const readable = [{ kind: 'auto_assign_referees' }];
    createDraftFromAction.mockResolvedValue(
      savedDraft({ draftType: 'referee_auto_assign', readable, uncheckedFighters: true }),
    );
    const answer = await run().result;
    expect(createDraftFromAction).toHaveBeenCalledExactlyOnceWith(
      EVENT,
      caller.userId,
      [autoAssignAction(['LSW-P2-M04', 'LSW-P2-M05'])],
      {
        source: 'mcp',
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(answer).toEqual({
      draft: readable,
      status: 'ready',
      ...CONFIRMED,
      notice: expect.stringContaining('MyClash cannot check these Fighters'),
    });
    expectNoRawIds(answer);
    expect(sealedIn(answer)).toMatchObject({ eventId: EVENT });
    // The words and the key are of one plan.
    expect(checkAutoAssign.mock.calls).toEqual([[EVENT]]);
  });

  it('refuses in maintenance, before any other read, and a caller who is no admin', async () => {
    world.readOnly = true;
    const { h, result } = run();
    expect(await result).toEqual({
      refusal: 'MyClash is in maintenance: nothing can change right now.',
    });
    expect(queriedTables(h.supabase.from)).toEqual(['feature_flags']);
    world.readOnly = false;
    assertOrgRole.mockRejectedValueOnce(forbidden());
    expect(await refused()).toBe("Only the organisation's admins can make drafts at FAL 2026.");
    expect(checkAutoAssign).not.toHaveBeenCalled();
  });

  it.each<[string, object, string]>([
    [
      'a locked board',
      { locked: true, changes: false },
      'Referee assignments are locked at this Event. Unlock them first, with draft_referee_unlock or in MyClash.',
    ],
    [
      'a plan that changes nobody, with how many places stay empty',
      { changes: false },
      'Nothing to do: auto-assign would change nobody. 2 places stay empty: the Referees page of MyClash says why.',
    ],
    [
      'a plan that changes nobody and leaves nothing empty',
      { changes: false, plan: { ...planOf([]), units: planOf([]).units.slice(2, 3) } },
      'Nothing to do: auto-assign would change nobody.',
    ],
    [
      'an Event where nothing waits',
      { changes: false, plan: { ...planOf([]), units: [] } },
      'Nothing to do: no Pool, Swiss round or bracket bout waits for referees at this Event.',
    ],
    [
      'a draft of 501 places in 500 units: Pool 3 says two, and 499 finals one each',
      {
        plan: {
          ...planOf([]),
          units: [planOf([]).units[1], ...Array(499).fill(planOf([]).units[0])],
        },
      },
      'This plan changes or leaves empty 501 places, and one draft holds at most 500. Fill them on the Referees page of MyClash.',
    ],
  ])('refuses %s', async (_what, over, words) => {
    checkAutoAssign.mockResolvedValue(checkOf([M04, M05], over));
    expect(await refused()).toBe(words);
  });

  it('takes a draft of 500 places: Pool 3 says two, and 498 finals one each', async () => {
    const [final, pool3] = planOf([]).units;
    const units = [pool3!, ...(Array(498).fill(final) as (typeof final)[])];
    checkAutoAssign.mockResolvedValue(checkOf([], { plan: { ...planOf([]), units } }));
    expect(await run().result).not.toHaveProperty('refusal');
  });

  it('counts the places the draft holds, as Apply does: 540 places, two of them said (K6)', async () => {
    const [, pool3, pool4] = planOf([]).units;
    const units = [pool3!, ...(Array(537).fill(pool4) as (typeof pool4)[])];
    checkAutoAssign.mockResolvedValue(checkOf([], { plan: { ...planOf([]), units } }));
    createDraftFromAction.mockResolvedValue(savedDraft({ draftType: 'referee_auto_assign' }));
    expect(await run().result).not.toHaveProperty('refusal');
    const [[, , [action]]] = createDraftFromAction.mock.calls as [[string, string, [object]]];
    expect(autoAssignFaults(action as Record<string, unknown>)).toEqual([]);
  });
});
