import { ConflictException, Logger } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShownDraftOptions } from '../../organizer-ai-assistant/organizer-ai-assistant.service';
import { applyDraft } from './apply-draft';
import {
  caller,
  engineApply,
  getDraft,
  harness,
  resetWorld,
  savedDraft,
  sealDraft,
} from './draft-tools.test-helper';
import { answer } from './mcp-answer';
import { expectNoRawIds } from './no-raw-ids.test-helper';

/**
 * The yes to a draft of the Event's referees (slice S8): the refusals of its owners that Claude may read,
 * each for its own kind of draft only, and what an Apply reports. The rest of `apply_draft` is
 * `apply-draft.refusals.test.ts`'s.
 */
const GENERIC = 'MyClash could not answer this. Try again later.';

/** The tool's text for a draft of `kind` whose Apply throws `code`, before the claim or after it. */
async function said(kind: string, code: string, claimed: boolean): Promise<string> {
  getDraft.mockResolvedValue(savedDraft({ readable: [{ kind }] }));
  engineApply.mockImplementation(
    async (_e: string, _d: string, _u: string, opts: ShownDraftOptions) => {
      if (claimed) opts.onClaimed?.();
      throw new ConflictException({ code, message: `Refused: ${code}.` });
    },
  );
  const { deps } = harness();
  const result = await answer('apply_draft', () => applyDraft(sealDraft(), caller, deps));
  expect(result.isError).toBe(true);
  expectNoRawIds(result);
  return (result.content[0] as { text: string }).text;
}

beforeEach(() => {
  resetWorld();
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

describe('apply_draft of the referees refuses', () => {
  it.each([
    ['update_referees', 'referee_has_refereed'],
    ['update_referees', 'referee_board_locked'],
    ['set_pool_crew', 'referee_board_locked'],
    ['auto_assign_referees', 'referee_board_locked'],
  ])('a draft of %s with %s, in its words', async (kind, code) => {
    expect(await said(kind, code, false)).toBe(`Refused: ${code}.`);
  });

  // After the claim too: the first place refused, so nothing was written.
  it.each(['referee_board_locked', 'referee_pool_changed'])(
    'a Pool whose first place its owner refuses with %s, in its words',
    async (code) => {
      expect(await said('set_pool_crew', code, true)).toBe(`Refused: ${code}.`);
    },
  );

  it('a plan of auto-assign whose write finds the board locked, in its words', async () => {
    const code = 'referee_board_locked';
    expect(await said('auto_assign_referees', code, true)).toBe(`Refused: ${code}.`);
  });

  it.each([
    ['register', 'referee_has_refereed'],
    ['generate_pools', 'referee_board_locked'],
    ['set_pool_crew', 'referee_has_refereed'],
    ['update_referees', 'referee_pool_changed'],
    ['auto_assign_referees', 'referee_plan_changed'],
    // It lists duties by their ids: the draft's own words are for that (`referee-lock-action.ts`).
    ['lock_referee_plan', 'referee_lock_impossible'],
  ])('a draft of %s whose owner says %s, never in those words', async (kind, code) => {
    expect(await said(kind, code, false)).toBe(GENERIC);
  });
});

it('apply_draft answers who of the referee list was changed, by name', async () => {
  const report = {
    done: ['Marc Roux'],
    skipped: [{ name: 'Paul Petit', reason: 'already_as_asked' }],
    notSaved: ['Anna Costa'],
  };
  const readable = [{ kind: 'update_referees' }];
  getDraft.mockResolvedValue(savedDraft({ readable }));
  engineApply.mockResolvedValue({ status: 'applied', report });
  const { deps } = harness();
  await expect(applyDraft(sealDraft(), caller, deps)).resolves.toEqual({
    result: 'Done',
    draft: readable,
    report,
  });
});
