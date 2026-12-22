/**
 * The draft types of the teams (slice S9) that hold no kind yet. The database takes them (migration 0347);
 * nothing makes a draft of one, and a row of one is never applied.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetHarness, service, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { draftRow, EVENT, seeded } from './organizer-ai-assistant.row-drafts.fixtures';

const NOT_YET: [string, string][] = [
  ['teams_save', 'save_teams'],
  ['team_delete', 'delete_team'],
  ['team_draw', 'draw_teams'],
  ['team_out', 'set_team_out'],
  ['team_ratings_refresh', 'refresh_team_ratings'],
];

describe('a draft type of the teams with no kind yet', () => {
  beforeEach(resetHarness);

  it.each(NOT_YET)('%s: no draft of its action (%s) is saved', async (_type, kind) => {
    const db = seeded([]);
    const action = { kind, tournamentId: TOURNAMENT_1 };
    await expect(
      service().createDraftFromAction(EVENT, 'user-1', [action], { source: 'mcp' }),
    ).rejects.toMatchObject({ status: 400, message: `Unsupported action: ${kind}` });
    expect(db.writes).toEqual([]);
  });

  it.each(NOT_YET)('%s: a row of it is not applied, and stays open', async (type, kind) => {
    const db = seeded([draftRow(type, [{ kind, tournamentId: TOURNAMENT_1 }])]);
    await expect(service().applyDraft(EVENT, 'draft-1', 'user-1')).rejects.toMatchObject({
      status: 400,
      message: expect.stringContaining(`Unsupported draft action: ${kind}`),
    });
    expect(db.writes).toEqual([]);
  });
});
