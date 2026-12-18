import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it } from 'vitest';
import { queriedTables } from '../../../common/testing/supabase-chain';
import type { ShownDraftOptions } from '../../organizer-ai-assistant/organizer-ai-assistant.service';
import { applyDraft, rejectDraft } from './apply-draft';
import {
  caller,
  engineApply,
  engineReject,
  getClient,
  getDraft,
  harness,
  id,
  key,
  resetWorld,
  sealDraft,
  world,
} from './draft-tools.test-helper';
import { answer } from './mcp-answer';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { CONFIRMATION_TTL_MS, sealConfirmation } from './write-confirmation';

const MAINTENANCE = 'MyClash is in maintenance: nothing can change right now.';
const STALE = 'This confirmation is not valid any more. Ask for the draft again.';
const NOT_ADMIN = "Only the organisation's admins can apply or reject drafts at FAL 2026.";
const GENERIC = 'MyClash could not answer this. Try again later.';

/** The two tools, run as the MCP server runs them: a refusal and a failure as their text. */
const tools = {
  apply_draft: (token: string) => answer('apply_draft', () => applyDraft(token, caller, deps())),
  reject_draft: (token: string) => answer('reject_draft', () => rejectDraft(token, caller, deps())),
};
type Tool = keyof typeof tools;

let current: ReturnType<typeof harness>;
const deps = () => current.deps;

/** The tool's text, checked to be an error with no raw id. */
async function said(tool: Tool, token: string): Promise<string> {
  const result = await tools[tool](token);
  expect(result.isError).toBe(true);
  expectNoRawIds(result);
  return (result.content[0] as { text: string }).text;
}

/** Each tool's engine call, for the tests that run both. */
const engine = { apply_draft: engineApply, reject_draft: engineReject };

const conflict = (code: string, message: string) => new ConflictException({ code, message });

/** The engine's Apply claims the draft, then an owner throws `error`. */
function failsAfterClaim(error: unknown) {
  engineApply.mockImplementation(
    async (_e: string, _d: string, _u: string, opts: ShownDraftOptions) => {
      opts.onClaimed?.();
      throw error;
    },
  );
}

beforeEach(() => {
  resetWorld();
  current = harness();
});

describe.each(['apply_draft', 'reject_draft'] as const)('%s refuses', (tool) => {
  it('in maintenance, before it opens the token or reads anything else', async () => {
    world.readOnly = true;
    current = harness();
    expect(await said(tool, sealDraft())).toBe(MAINTENANCE);
    expect(queriedTables(current.supabase.from)).toEqual(['feature_flags']);
    expect(getClient).not.toHaveBeenCalled();
    expect(engine[tool]).not.toHaveBeenCalled();
  });

  it('a garbled token, before it reads the Event', async () => {
    expect(await said(tool, 'not-a-token')).toBe(STALE);
    expect(queriedTables(current.supabase.from)).toEqual(['feature_flags']);
  });

  it('a token sealed for another person, another app, or expired', async () => {
    expect(await said(tool, sealDraft({ ...caller, userId: id(92) }))).toBe(STALE);
    expect(await said(tool, sealDraft({ ...caller, clientId: id(93) }))).toBe(STALE);
    expect(await said(tool, sealDraft(caller, Date.now() - CONFIRMATION_TTL_MS - 1))).toBe(STALE);
    expect(engine[tool]).not.toHaveBeenCalled();
  });

  it("a referee swap's confirmation, sealed for this person and app", async () => {
    const swap = sealConfirmation(
      key,
      {
        kind: 'referee',
        sub: caller.userId,
        cid: caller.clientId,
        matchId: id(50),
        role: 'referee',
        personId: id(60),
        prev: null,
        next: id(60),
        codes: [],
      },
      Date.now(),
    ).token;
    expect(await said(tool, swap)).toBe(STALE);
    // Refused by its kind, before any read: no Event is looked for.
    expect(queriedTables(current.supabase.from)).toEqual(['feature_flags']);
    expect(engine[tool]).not.toHaveBeenCalled();
  });

  it.each(['completed', 'archived'])('at an Event that is %s', async (status) => {
    world.eventStatus = status;
    current = harness();
    expect(await said(tool, sealDraft())).toBe('FAL 2026 is over: nothing there can change now.');
    expect(engine[tool]).not.toHaveBeenCalled();
  });

  it.each([
    ['closed', 'This draft is already applied.'],
    ['changed since it was shown', 'This draft changed since it was shown. Show it again.'],
  ])('a draft %s, in the engine’s words', async (_case, message) => {
    engine[tool].mockRejectedValue(conflict('draft_closed', message));
    expect(await said(tool, sealDraft())).toBe(message);
  });

  it('a person below admin', async () => {
    engine[tool].mockRejectedValue(new ForbiddenException('Requires admin role or higher'));
    expect(await said(tool, sealDraft())).toBe(NOT_ADMIN);
  });

  it('with the generic failure, never the words, for a refusal it does not know', async () => {
    engine[tool].mockRejectedValue(new NotFoundException(`AI assistant draft ${id(5)} not found`));
    expect(await said(tool, sealDraft())).toBe(GENERIC);
    engine[tool].mockRejectedValue(conflict('phase_exists', `Phase ${id(6)} exists`));
    expect(await said(tool, sealDraft())).toBe(GENERIC);
  });
});

describe('apply_draft refuses', () => {
  it('a schedule draft whose bout now overlaps another, in the engine’s words', async () => {
    const message = 'A bout of this draft overlaps another on its piste.';
    engineApply.mockRejectedValue(conflict('schedule_collision', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  it("a person below admin, at the draft's read", async () => {
    getDraft.mockRejectedValue(new ForbiddenException('Requires admin role or higher'));
    expect(await said('apply_draft', sealDraft())).toBe(NOT_ADMIN);
    expect(engineApply).not.toHaveBeenCalled();
  });

  it("a draft's own check before the claim, in its words", async () => {
    engineApply.mockRejectedValue(new BadRequestException('Only ready drafts can be applied'));
    expect(await said('apply_draft', sealDraft())).toBe(
      'MyClash cannot apply this draft: Only ready drafts can be applied',
    );
  });

  // Design §4b: some owners name an id in a 400 (`phases.service.ts`, `registration-authz.ts`).
  it.each([
    ['a 400', new BadRequestException(`Phase ${id(77)} has no pool for ${id(78)}`)],
    ['a 403', new ForbiddenException(`Registration ${id(79)} is not yours`)],
  ])(
    'an owner’s %s after the claim with the generic failure: its id never shows',
    async (_c, e) => {
      failsAfterClaim(e);
      expect(await said('apply_draft', sealDraft())).toBe(GENERIC);
    },
  );
});

describe('reject_draft refuses', () => {
  it('a 400 with the generic failure: no check of the reject is a 400', async () => {
    engineReject.mockRejectedValue(
      new BadRequestException('Draft organization could not be resolved'),
    );
    expect(await said('reject_draft', sealDraft())).toBe(GENERIC);
  });
});
