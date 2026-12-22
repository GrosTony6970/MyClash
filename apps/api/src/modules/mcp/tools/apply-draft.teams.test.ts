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

/**
 * The yes to a draft of teams (slice S9): the two refusals Claude may read, each saying that nothing was
 * saved, and no other kind's draft says them.
 */
async function said(kind: string, code: string, claimed: boolean): Promise<string> {
  getDraft.mockResolvedValue(savedDraft({ readable: [{ kind }] }));
  engineApply.mockImplementation(
    async (_e: string, _d: string, _u: string, opts: ShownDraftOptions) => {
      if (claimed) opts.onClaimed?.();
      const params = { personName: 'Tom Berger' };
      throw new ConflictException({ code, message: `Refused: ${code}.`, params });
    },
  );
  const { deps } = harness();
  const result = await answer('apply_draft', () => applyDraft(sealDraft(), caller, deps));
  expect(result.isError).toBe(true);
  expect(JSON.stringify(result)).not.toContain('Tom Berger');
  return (result.content[0] as { text: string }).text;
}

beforeEach(() => {
  resetWorld();
  vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
});

// The status is written: the repair is said, never "Apply stopped" alone, and for no other kind.
describe('a team whose way out or back stopped half-way', () => {
  it.each(['team_out_stopped', 'team_back_stopped'])('%s says how to repair it', async (code) => {
    expect(await said('set_team_out', code, true)).toBe(`Refused: ${code}.`);
    expect(await said('save_teams', code, true)).toContain('Apply stopped before it finished.');
  });
});

describe('the yes to a Team draw', () => {
  const report = (made: object[] | null) => ({
    ...{ done: [], skipped: [], notSaved: [] },
    teams: { made, leftOut: [], ratingsNotRead: false },
  });

  it.each<[string, object[] | null, object]>([
    ['answers the teams it made', [{ team: 'Team 1', seats: [], rules: [] }], {}],
    // They are written: never "Apply stopped before it finished".
    [
      'whose teams could not be read back says that they are drawn, and where they are',
      null,
      {
        note:
          'The teams are drawn. MyClash could not read them back just now: read them with ' +
          'tournament_teams.',
      },
    ],
  ])('%s', async (_, made, more) => {
    const draft = [{ kind: 'draw_teams' }];
    getDraft.mockResolvedValue(savedDraft({ readable: draft }));
    engineApply.mockResolvedValue({ status: 'applied', report: report(made) });
    expect(await applyDraft(sealDraft(), caller, harness().deps)).toEqual({
      result: 'Done',
      draft,
      report: report(made),
      ...more,
    });
  });
});

describe.each(['save_teams', 'delete_team', 'draw_teams', 'set_team_out', 'refresh_team_ratings'])(
  'apply_draft of %s refuses',
  (kind) => {
    it('a Tournament that is over, before the claim, in its words', async () => {
      expect(await said(kind, 'teams_over', false)).toBe('Refused: teams_over.');
    });

    // Not "Apply stopped before it finished": the one write is all or none, and it wrote none.
    it('teams that changed under the write, after the claim, in its words', async () => {
      expect(await said(kind, 'teams_changed_meanwhile', true)).toBe(
        'Refused: teams_changed_meanwhile.',
      );
    });

    it('an owner’s own code, never in its words', async () => {
      expect(await said(kind, 'team_member_elsewhere', true)).toContain(
        'Apply stopped before it finished.',
      );
      expect(await said('register', 'teams_changed_meanwhile', false)).toBe(
        'MyClash could not answer this. Try again later.',
      );
    });
  },
);
