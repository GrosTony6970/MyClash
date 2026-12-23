import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queriedTables } from '../../../common/testing/supabase-chain';
import type { ShownDraftOptions } from '../../organizer-ai-assistant/organizer-ai-assistant.service';
import { applyDraft, rejectDraft } from './apply-draft';
import {
  assertOrgRole,
  caller,
  DRAFT,
  engineApply,
  engineReject,
  forbidden,
  getClient,
  getDraft,
  harness,
  id,
  key,
  ORG,
  resetWorld,
  savedDraft,
  sealDraft,
  SHOWN,
  world,
} from './draft-tools.test-helper';
import { answer } from './mcp-answer';
import { expectNoRawIds } from './no-raw-ids.test-helper';
import { CONFIRMATION_TTL_MS, sealConfirmation } from './write-confirmation';

const MAINTENANCE = 'MyClash is in maintenance: nothing can change right now.';
const STALE = 'This confirmation is not valid any more. Ask for the draft again.';
const NOT_ADMIN = "Only the organisation's admins can apply or reject drafts at FAL 2026.";
const GENERIC = 'MyClash could not answer this. Try again later.';
const STOPPED =
  'Apply stopped before it finished. Part of it may have run, so this draft cannot be applied ' +
  'again. Check the Event in MyClash, then ask for a new draft.';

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

/** The draft as shown holds one action of `kind`. */
const shownAs = (kind: string) => getDraft.mockResolvedValue(savedDraft({ readable: [{ kind }] }));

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

  it('at an Event that is gone, before the draft engine', async () => {
    const gone = sealConfirmation(
      key,
      {
        kind: 'draft',
        sub: caller.userId,
        cid: caller.clientId,
        draftId: DRAFT,
        eventId: id(99),
        updatedAt: SHOWN,
      },
      Date.now(),
    ).token;
    expect(await said(tool, gone)).toBe(STALE);
    expect(getDraft).not.toHaveBeenCalled();
    expect(engine[tool]).not.toHaveBeenCalled();
  });

  it('at an Event hidden from the person (a draft one, not a member), before the draft engine', async () => {
    world.eventStatus = 'draft';
    current = harness();
    assertOrgRole.mockRejectedValue(forbidden());
    expect(await said(tool, sealDraft())).toBe(STALE);
    expect(assertOrgRole).toHaveBeenCalledWith(ORG, caller.userId, 'read_only');
    expect(getDraft).not.toHaveBeenCalled();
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
    ['MyClash closed itself', 'MyClash closed this draft.', 'people_draft_closed'],
  ])('a draft %s, in the engine’s words', async (_case, message, code = 'draft_closed') => {
    engine[tool].mockRejectedValue(conflict(code, message));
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

  it('an Event draft whose Event changed since it was shown, in the engine’s words', async () => {
    const message = 'The Event changed since this draft was shown. Ask for a new one.';
    engineApply.mockRejectedValue(conflict('event_changed', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  // The engine refuses an Event draft's one action before it writes: "nothing was changed" is true.
  it('an Event draft whose Event changed during the Apply, in the engine’s words', async () => {
    const message =
      'The Event changed while this draft was being applied; nothing was changed. Ask for a new draft.';
    failsAfterClaim(conflict('event_changed', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  // S4: before the claim, a piste name the Event took since the draft was shown.
  it('a piste draft whose name the Event has taken since it was shown, in the engine’s words', async () => {
    const message =
      'The Event already has a piste named "Piste 5". Ask for a new draft with another name.';
    engineApply.mockRejectedValue(conflict('lice_name_taken', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  // S4: a bout fought on the piste a delete draft names, before the claim or at the owner.
  it('a piste delete whose piste has a fought bout, in the owner’s words', async () => {
    const message =
      'A bout has been fought on this piste: it cannot be deleted, because its results name it.';
    engineApply.mockRejectedValue(conflict('lice_has_started_bouts', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  // The Publish button refuses before it writes, so its words are true after the claim too.
  it('a status draft whose Event started as it was published, in the button’s words', async () => {
    const message = 'This Event is running now: it cannot be published from here.';
    failsAfterClaim(conflict('event_status_changed', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  // S5: a Tournament's Publish refuses before it writes too, before the claim or at the owner.
  it('a Tournament status draft whose Tournament started, in the owner’s words', async () => {
    const message = 'This Tournament is running now: it cannot be published from here.';
    shownAs('set_tournament_status');
    failsAfterClaim(conflict('tournament_status_changed', message));
    expect(await said('apply_draft', sealDraft())).toBe(message);
  });

  // S5b, review M2: a settings draft's one update, refused by a trigger, wrote nothing; the save's
  // own refusals come before the claim. Each passes in its own words, never as "part may have run".
  it.each([
    ['entrant_kind_settled', 'This Tournament already has entrants, so its kind cannot change.'],
    ['kind_locked_by_phase', 'Delete the Pools and the bracket first.'],
    ['format_below_rounds', 'Delete the later pool rounds first.'],
    ['league_link_blocks_team', 'Remove the League link first: League points belong to persons.'],
    ['rules_changed_since_read', 'The rules of this tournament changed since you opened them.'],
    ['tournament_completed', 'This tournament has ended. Set it back to running first.'],
  ])(
    'a settings draft whose write %s refused after the claim, in its words',
    async (reason, message) => {
      shownAs('update_tournament');
      failsAfterClaim(new ConflictException({ reason, message }));
      expect(await said('apply_draft', sealDraft())).toBe(message);
    },
  );

  it.each([
    'tournament_started_ruleset',
    'format_drops_phase',
    'format_round_drawn',
    'ranking_card_settled',
    'entrant_kind_field',
    'team_default_size_outside_rule',
    'duels_on_individual',
    'swiss_with_pool_rounds',
  ])('a settings draft the save refuses with %s before the claim, in its words', async (code) => {
    shownAs('update_tournament');
    engineApply.mockRejectedValue(conflict(code, `Refused: ${code}.`));
    expect(await said('apply_draft', sealDraft())).toBe(`Refused: ${code}.`);
  });

  // S5c, review M3: a Tournament delete the Delete button refuses, before the claim or from the
  // owner's 403 after it (said as our 409): never "only admins", never "part may have run".
  const failsBeforeClaim = (error: unknown) => engineApply.mockRejectedValue(error);
  it.each([
    ['tournament_started', 'before', failsBeforeClaim],
    ['tournament_has_results', 'before', failsBeforeClaim],
    ['tournament_started', 'after', failsAfterClaim],
    ['tournament_has_results', 'after', failsAfterClaim],
  ])(
    'a Tournament delete refused with %s %s the claim, in its words',
    async (code, _when, fail) => {
      shownAs('delete_tournament');
      fail(conflict(code, `Refused: ${code}.`));
      expect(await said('apply_draft', sealDraft())).toBe(`Refused: ${code}.`);
    },
  );

  // S6: a registrations draft's own two, before the claim only.
  it.each(['tournament_over', 'tournament_full'])(
    'a registrations draft refused with %s, in its words',
    async (code) => {
      shownAs('register');
      failsBeforeClaim(conflict(code, `Refused: ${code}.`));
      expect(await said('apply_draft', sealDraft())).toBe(`Refused: ${code}.`);
    },
  );

  // S6: somebody a removal draft cannot take out.
  it.each(['registration_has_started_bouts', 'registration_in_forfeit', 'referee_board_locked'])(
    'a removal draft refused with %s, in its words',
    async (code) => {
      shownAs('unregister');
      failsBeforeClaim(conflict(code, `Refused: ${code}.`));
      expect(await said('apply_draft', sealDraft())).toBe(`Refused: ${code}.`);
    },
  );

  // S7: a pool round drawn since, before the claim or at the write, and one that moved under it.
  it.each([
    ['draw_pool_round', 'round_not_over', failsAfterClaim],
    ['draw_pool_round', 'later_round_drawn', failsBeforeClaim],
    ['draw_pool_round', 'scored_bouts_would_be_discarded', failsAfterClaim],
    ['prepare_pool_round', 'round_already_drawn', failsBeforeClaim],
    ['prepare_pool_round', 'round_already_drawn', failsAfterClaim],
    ['prepare_pool_round', 'round_changed_meanwhile', failsAfterClaim],
    ['generate_pools', 'pools_changed_meanwhile', failsAfterClaim],
  ])('a draft of %s refused with %s, in its words', async (kind, code, fail) => {
    shownAs(kind);
    fail(conflict(code, `Refused: ${code}.`));
    expect(await said('apply_draft', sealDraft())).toBe(`Refused: ${code}.`);
  });

  // A kind's code passes only for a draft of the kind whose owner says it.
  it.each([
    ['register', 'registration_has_started_bouts', failsBeforeClaim, GENERIC],
    ['assign_referee', 'referee_board_locked', failsAfterClaim, STOPPED],
    ['unregister', 'tournament_over', failsBeforeClaim, GENERIC],
    ['update_tournament', 'tournament_full', failsBeforeClaim, GENERIC],
    ['add_people', 'tournament_over', failsBeforeClaim, GENERIC],
    ['register', 'tournament_has_results', failsAfterClaim, STOPPED],
    ['generate_pools', 'format_drops_phase', failsBeforeClaim, GENERIC],
    ['generate_pools', 'tournament_status_changed', failsBeforeClaim, GENERIC],
    ['update_tournament', 'tournament_has_results', failsBeforeClaim, GENERIC],
    ['delete_tournament', 'entrant_kind_settled', failsAfterClaim, STOPPED],
    ['generate_pools', 'round_already_drawn', failsBeforeClaim, GENERIC],
  ])('a draft of %s whose owner says %s, never in those words', async (kind, code, fail, words) => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    shownAs(kind);
    fail(conflict(code, `Refused: ${code}.`));
    expect(await said('apply_draft', sealDraft())).toBe(words);
    logged.mockRestore();
  });

  // Review M1: some owners name their 409 `reason`, not `code`; only its message passes.
  it('an allowed conflict named by its reason, with its message only', async () => {
    const message = 'This Tournament is completed now: it cannot be set back to draft from here.';
    shownAs('set_tournament_status');
    const body = { reason: 'tournament_status_changed', message, phaseId: id(77) };
    engineApply.mockRejectedValue(new ConflictException(body));
    const words = await said('apply_draft', sealDraft());
    expect(words).toBe(message);
    expectNoRawIds(words);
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

  // A schedule draft reaches owner code before the claim (`assertPlacementsFit`), and some owners
  // name an id in a 400 (`phases.service.ts`, `registration-authz.ts`).
  it('a 400 before the claim whose words name an id, with the generic failure', async () => {
    engineApply.mockRejectedValue(new BadRequestException(`Match ${id(76)} is not in this Event`));
    expect(await said('apply_draft', sealDraft())).toBe(GENERIC);
  });

  // Ruling 997: after the claim the draft is closed for good, and some actions may have run.
  it.each([
    ['a 400', new BadRequestException(`Phase ${id(77)} has no pool for ${id(78)}`)],
    ['a 403', new ForbiddenException(`Registration ${id(79)} is not yours`)],
    ['a failed read', new Error(`pools read failed for ${id(80)}`)],
  ])(
    'an owner’s %s after the claim as an Apply that stopped part-way: its id never shows',
    async (_c, e) => {
      const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      failsAfterClaim(e);
      expect(await said('apply_draft', sealDraft())).toBe(STOPPED);
      // The cause goes to the log, as a tool's failure does.
      expect(logged).toHaveBeenCalledWith(`mcp tool apply_draft failed: ${e.message}`);
      logged.mockRestore();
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
