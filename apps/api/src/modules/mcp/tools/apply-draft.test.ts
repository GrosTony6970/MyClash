import { beforeEach, describe, expect, it, vi } from 'vitest';
import { filtersFor, selectsFor } from '../../../common/testing/supabase-chain';
import { applyDraft, rejectDraft } from './apply-draft';
import {
  caller,
  DRAFT,
  engineApply,
  engineReject,
  EVENT,
  getClient,
  getDraft,
  harness,
  resetWorld,
  savedDraft,
  sealDraft,
  SHOWN,
} from './draft-tools.test-helper';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * Ruling 1045. Marie asks Claude for 4 Pools; the draft tool answers the draft in words and a
 * confirmation. She says yes: `apply_draft` applies it through the draft engine's own Apply, as
 * the Apply button does, for the draft as it was shown. She says no: `reject_draft` marks it
 * rejected (1045b). The refusals are `apply-draft.refusals.test.ts`'s.
 */

const READABLE = [{ kind: 'generate_pools', tournament: { name: 'Longsword Open' }, poolCount: 4 }];

/** A promise the test settles by hand: an Apply still running. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  resetWorld();
  getDraft.mockResolvedValue(savedDraft({ readable: READABLE }));
});

describe('apply_draft', () => {
  it('applies the draft as shown, through the Apply of MyClash, naming the app', async () => {
    const h = harness();
    const answer = await applyDraft(sealDraft(), caller, h.deps);

    expect(answer).toEqual({ result: 'Done', draft: READABLE });
    expectNoRawIds(answer);
    expect(getDraft).toHaveBeenCalledWith(EVENT, DRAFT, caller.userId);
    expect(engineApply).toHaveBeenCalledTimes(1);
    expect(engineApply).toHaveBeenCalledWith(EVENT, DRAFT, caller.userId, {
      expectedUpdatedAt: SHOWN,
      auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      onClaimed: expect.any(Function),
    });
  });

  // Slice S6: a people draft writes a list one by one, so its yes says who was left out.
  it('answers the report of a people draft, and no other result of the Apply', async () => {
    const report = { done: ['Léa Martin'], skipped: [], notSaved: ['Tom Roux'] };
    const appliedResults = [{ kind: 'add_people', result: report }];
    engineApply.mockResolvedValue({ id: DRAFT, status: 'applied', appliedResults, report });
    const answer = await applyDraft(sealDraft(), caller, harness().deps);

    expect(answer).toEqual({ result: 'Done', draft: READABLE, report });
    expectNoRawIds(answer);
  });

  it('reads the Event by the id the confirmation seals, through the public Event gate', async () => {
    const h = harness();
    await applyDraft(sealDraft(), caller, h.deps);

    expect(selectsFor(h.supabase.from, 'events')).toEqual([
      'id, name, slug, start_date, end_date, status, timezone, city, country, organization_id, event_kind',
    ]);
    expect(filtersFor(h.supabase.from, 'events', 'eq')).toEqual([['id', EVENT]]);
  });

  it("reads the app's name before the Event and the draft, outside the write window", async () => {
    await applyDraft(sealDraft(), caller, harness().deps);

    expect(getClient).toHaveBeenCalledWith(caller.clientId);
    const named = getClient.mock.invocationCallOrder[0]!;
    expect(named).toBeLessThan(getDraft.mock.invocationCallOrder[0]!);
    expect(named).toBeLessThan(engineApply.mock.invocationCallOrder[0]!);
  });
});

describe('reject_draft', () => {
  it('rejects the draft as shown, through the Reject of MyClash, naming the app', async () => {
    const answer = await rejectDraft(sealDraft(), caller, harness().deps);

    expect(answer).toEqual({ result: 'Rejected' });
    expect(engineReject).toHaveBeenCalledWith(
      EVENT,
      DRAFT,
      caller.userId,
      { status: 'rejected' },
      {
        expectedUpdatedAt: SHOWN,
        auditExtra: { via: 'mcp', clientId: caller.clientId, clientName: 'Claude' },
      },
    );
    expect(engineApply).not.toHaveBeenCalled();
  });

  it("reads the app's name before the reject, outside the write window", async () => {
    await rejectDraft(sealDraft(), caller, harness().deps);

    expect(getClient).toHaveBeenCalledWith(caller.clientId);
    expect(getClient.mock.invocationCallOrder[0]!).toBeLessThan(
      engineReject.mock.invocationCallOrder[0]!,
    );
  });
});

describe('one Claude write per Event at a time', () => {
  it('holds a reject of the Event until the apply running there settles', async () => {
    const running = deferred<unknown>();
    engineApply.mockReturnValue(running.promise);
    const h = harness();

    const apply = applyDraft(sealDraft(), caller, h.deps);
    // The apply is inside the lock, waiting on its write.
    await vi.waitFor(() => expect(engineApply).toHaveBeenCalledTimes(1));
    const reject = rejectDraft(sealDraft(), caller, h.deps);
    await new Promise((r) => setTimeout(r, 20));
    expect(engineReject).not.toHaveBeenCalled();

    running.resolve({ status: 'applied' });
    await apply;
    await reject;
    expect(engineReject).toHaveBeenCalledTimes(1);
  });

  it('holds a second apply of the Event until the first settles', async () => {
    const running = deferred<unknown>();
    engineApply.mockReturnValueOnce(running.promise);
    const h = harness();

    const first = applyDraft(sealDraft(), caller, h.deps);
    await vi.waitFor(() => expect(engineApply).toHaveBeenCalledTimes(1));
    const second = applyDraft(sealDraft(), caller, h.deps);
    await new Promise((r) => setTimeout(r, 20));
    expect(engineApply).toHaveBeenCalledTimes(1);
    expect(getDraft).toHaveBeenCalledTimes(1);

    running.resolve({ status: 'applied' });
    await first;
    await second;
    expect(engineApply).toHaveBeenCalledTimes(2);
  });
});
