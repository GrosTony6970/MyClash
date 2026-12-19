import { beforeEach, describe, expect, it } from 'vitest';
import { writesTo } from '../../common/testing/supabase-chain';
import { resetHarness, service, TOURNAMENT_1 } from './organizer-ai-assistant.harness';
import { DRAFTS, draftRow, EVENT, seededWith } from './organizer-ai-assistant.row-drafts.fixtures';

/**
 * Claude's Tournament drafts in the draft engine (slice S5; rulings 1049, 1050, 1058, 1059.2):
 * Marie tells Claude "make the Pools 7", "delete the Sabre Open" or "publish the Longsword Open".
 * Each kind has its own draft type, which only Claude makes, and holds one action that names its
 * Tournament by id.
 */

const SETTINGS = { kind: 'update_tournament', tournamentId: TOURNAMENT_1, name: 'Longsword Open' };
const DELETE = { kind: 'delete_tournament', tournamentId: TOURNAMENT_1, name: 'Sabre Open' };
const STATUS = { kind: 'set_tournament_status', tournamentId: TOURNAMENT_1, status: 'published' };

/** The Lyon Open with its Longsword Open. */
const withTournament = (drafts: Parameters<typeof seededWith>[1]) =>
  seededWith({ tournaments: { rows: [{ id: TOURNAMENT_1, event_id: EVENT }] } }, drafts);

beforeEach(resetHarness);

describe('the save of a Tournament draft: Claude only (design §4b)', () => {
  it.each([SETTINGS, DELETE, STATUS])(
    'refuses %o from the in-app chat, whatever its model sends: nothing saved',
    async (action) => {
      const db = withTournament([]);

      await expect(
        service().createDraftFromAction(EVENT, 'user-1', [action], { source: 'chat' }),
      ).rejects.toThrow(`Unsupported action: ${action.kind}`);
      expect(db.writes).toEqual([]);
    },
  );
});

/**
 * One owner of type ↔ kind (`ACTION_KIND_TO_DRAFT_TYPE`): an edit of a draft's actions (the PATCH)
 * cannot put another Tournament kind into a Tournament draft, nor name its Tournament by name.
 */
describe("an edit of a Tournament draft's actions keeps the draft's one kind", () => {
  it.each([
    [
      'tournament_settings',
      DELETE,
      "Tournament settings drafts can only change a Tournament's settings",
    ],
    ['tournament_delete', STATUS, 'Tournament delete drafts can only delete a Tournament'],
    [
      'tournament_status',
      SETTINGS,
      "Tournament status drafts can only change a Tournament's status",
    ],
    [
      'tournament_status',
      { ...STATUS, tournamentId: 'Longsword Open' },
      'tournamentId must be an id',
    ],
  ])('a %s draft refuses %o', async (type, action, words) => {
    const db = withTournament([draftRow(type, [])]);

    await service().updateDraft(EVENT, 'draft-1', 'user-1', { proposedActions: [action] });

    const [write] = writesTo(db, DRAFTS);
    expect(write?.row).toMatchObject({ status: 'failed' });
    const { errors } = (write?.row as { validation_state: { errors: string[] } }).validation_state;
    expect(errors.join('; ')).toContain(words);
  });
});
