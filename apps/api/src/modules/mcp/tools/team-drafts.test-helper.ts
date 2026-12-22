/**
 * A draft tool of the teams (slice S9) asked over the team Tournament of `team-drafts.fixtures.ts`, through
 * the real owners of the teams. Test-only: `apps/api/tsconfig.build.json` lists it by path.
 */
import type { ReadableDraftAction } from '@myclash/types';
import { expect } from 'vitest';
import {
  teamOwners,
  teamTables,
  type TeamWorld,
} from '../../organizer-ai-assistant/team-drafts.fixtures';
import type { McpCaller, McpToolDeps } from '../mcp-server';
import type { DraftAnswer } from './draft-gate';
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
  TOURNAMENT,
  world,
} from './draft-tools.test-helper';
import type { McpRefusal } from './mcp-answer';
import { expectNoRawIds } from './no-raw-ids.test-helper';

type Tool<Args> = (
  args: Args,
  caller: McpCaller,
  deps: McpToolDeps,
) => Promise<DraftAnswer | McpRefusal>;
type Named = { event: string; tournament: string };
type Over = Partial<TeamWorld>;

type Asked<Args> = Omit<Args, keyof Named> & Partial<Named>;

/** One tool, and the words of its kind: how a draft of it is asked, answered and refused. */
export function teamTool<Args extends Named>(
  tool: Tool<Args>,
  readable: (action: Record<string, unknown>) => ReadableDraftAction,
) {
  const ask = (args: Asked<Args>, over: Over = {}) => {
    world.tables = teamTables({ eventId: EVENT, tournamentId: TOURNAMENT, ...over }).tables;
    const h = harness();
    const deps = { ...(h.deps as object), ...teamOwners(h.supabase.service) } as never;
    const whole = { event: 'fal-2026', tournament: 'team-open', ...args } as unknown as Args;
    return { h, result: tool(whole, caller, deps) };
  };
  return {
    /** The words the draft is answered in: saved once, with a confirmation, and no raw id. */
    async drafted(args: Asked<Args>, over?: Over) {
      // The engine answers the draft in the words of the action it saved.
      createDraftFromAction.mockImplementation(async (_event, _user, [action]) =>
        savedDraft({ readable: [readable(JSON.parse(JSON.stringify(action)))] }),
      );
      const { h, result } = ask(args, over);
      const answer = (await result) as DraftAnswer;
      expect(answer).toMatchObject({ status: 'ready', ...CONFIRMED });
      expect(createDraftFromAction).toHaveBeenCalledOnce();
      expect(createDraftFromAction.mock.calls[0]!.slice(0, 2)).toEqual([EVENT, caller.userId]);
      expect(h.supabase.writes).toEqual([]);
      expectNoRawIds(answer);
      return answer.draft[0]!;
    },
    /** The refusal: nothing saved, no raw id, no address. */
    async refused(args: Asked<Args>, over?: Over): Promise<string> {
      const { h, result } = ask(args, over);
      const answer = (await result) as McpRefusal;
      expect(createDraftFromAction).not.toHaveBeenCalled();
      expect(h.supabase.writes).toEqual([]);
      expectNoRawIds(answer);
      expect(answer.refusal).not.toContain('@');
      return answer.refusal;
    },
  };
}

/** What each tool of the teams refuses before it looks at a team, asked with `args`. */
export async function expectGate<Args extends object>(
  refused: (args: Args, over?: Over) => Promise<string>,
  args: Args,
): Promise<void> {
  expect(await refused(args, { tournament: { status: 'completed' } })).toBe(
    'This Tournament has ended or been archived: its teams can no longer be changed.',
  );
  expect(await refused(args, { tournament: { entrant_kind: 'individual' } })).toContain(
    'takes Fighters one by one, so it has no teams',
  );
  expect(await refused({ ...args, tournament: 'sabre-open' })).toBe(
    'No Tournament "sabre-open" at FAL 2026 that you can see.',
  );
  assertOrgRole.mockRejectedValue(forbidden());
  expect(await refused(args)).toBe("Only the organisation's admins can make drafts at FAL 2026.");
  resetWorld();
  world.eventStatus = 'archived';
  expect(await refused(args)).toBe('FAL 2026 is over: nothing there can change now.');
  resetWorld();
  world.readOnly = true;
  expect(await refused(args)).toBe('MyClash is in maintenance: nothing can change right now.');
}
