/**
 * Ruling 1126: the MCP referee tools say what every screen that assigns referees says. A bout
 * whose unit holds a team MyClash cannot fully check (a seat with no name, a member with no
 * Global Person) carries the cannot-check notice, on the preview and on the apply. The flag is
 * the referee board's own (`uncheckedFighters` on the judged unit, through `judgeVerdict`); the
 * board's tests prove when it is set. The notice blocks nothing.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import type { ApplyRefereeAnswer } from './apply-referee-assignment';
import { answer, isRefusal } from './mcp-answer';
import type { PreviewRefereeAnswer } from './preview-referee-assignment';
import {
  apply,
  caller,
  crewRow,
  DECLARANT,
  fine,
  JEAN,
  judgeVerdict,
  key,
  MATCH,
  PAUL,
  preview,
  resetWorld,
  seal,
  setRefereeRoleAssignment,
  world,
} from './preview-referee-assignment.test-helper';
import { openConfirmation } from './write-confirmation';

const unchecked = { ...fine, uncheckedFighters: true };

const IN_POOL_2 =
  'MyClash cannot check these Fighters: a seat may have no name, or a member no MyClash ' +
  'profile (teams in Pool 2). If Paul Martin fights for one of them, MyClash cannot see it. ' +
  'This notice blocks nothing.';

async function previewed(over: Parameters<typeof preview>[0] = {}): Promise<PreviewRefereeAnswer> {
  const result = await preview(over);
  if (isRefusal(result)) throw new Error(`refused: ${result.refusal}`);
  return result;
}

async function applied(token: string): Promise<ApplyRefereeAnswer> {
  const result = await apply(token);
  if (isRefusal(result)) throw new Error(`refused: ${result.refusal}`);
  return result;
}

beforeEach(() => {
  resetWorld();
  world.crew = [crewRow(JEAN, DECLARANT, 'match')];
});

describe('the referee tools say when MyClash cannot check a team (ruling 1126)', () => {
  it('a preview on a bout of a team Pool it cannot check carries the notice, unsealed', async () => {
    judgeVerdict.mockResolvedValue(unchecked);
    const answer = await previewed();
    expect(answer).toMatchObject({
      level: 'fine',
      warnings: [],
      uncheckedFighters: true,
      notice: IN_POOL_2,
    });
    // Not a warning to confirm: the token seals no code for it.
    expect(
      openConfirmation(key, answer.confirmation, caller, Date.now(), 'referee')?.codes,
    ).toEqual([]);
  });

  it('names the bout, not a Pool, on a bracket bout', async () => {
    judgeVerdict.mockResolvedValue(unchecked);
    world.bouts = [{ ...world.bouts[0]!, pool_id: null, pools: null }];
    const answer = await previewed({ match: 'LSW-M04' });
    expect(answer.notice).toBe(IN_POOL_2.replace('in Pool 2', 'on LSW-M04'));
  });

  it('an apply on that bout writes, and answers Done with the notice', async () => {
    judgeVerdict.mockResolvedValue(unchecked);
    expect(await applied(seal())).toMatchObject({
      result: 'Done',
      to: 'Paul Martin',
      uncheckedFighters: true,
      notice: IN_POOL_2,
    });
    expect(setRefereeRoleAssignment).toHaveBeenCalledWith(MATCH, DECLARANT, PAUL, false);
  });

  it('a bout the board can fully check gives no notice, on the preview and on the apply', async () => {
    const quiet = { uncheckedFighters: false, notice: null };
    expect(await previewed()).toMatchObject(quiet);
    expect(await applied(seal())).toMatchObject(quiet);
  });

  it('a removal is not judged and gives no notice', async () => {
    const quiet = { uncheckedFighters: false, notice: null };
    expect(await previewed({ referee: null })).toMatchObject(quiet);
    expect(await applied(seal({ personId: null, next: null }))).toMatchObject(quiet);
    expect(judgeVerdict).not.toHaveBeenCalled();
  });

  // The board's roster read throws on a failure; the tool never answers as if the team was checked.
  it('a failed judging answers the generic failure, never a quiet preview', async () => {
    judgeVerdict.mockRejectedValue(new Error('team roster read failed'));
    const result = await answer('preview_referee_assignment', () => preview());
    expect(result).toEqual({
      isError: true,
      content: [{ type: 'text', text: 'MyClash could not answer this. Try again later.' }],
    });
  });
});
