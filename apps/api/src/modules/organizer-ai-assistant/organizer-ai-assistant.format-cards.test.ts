import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_FORMAT, FORMAT_CARD_IDS, withCard } from '@myclash/types/tournament-format';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { ORGANIZER_CHAT_TOOLS } from '../organizer-chat/organizer-chat.tools';
import { withStampedRules } from '../phases/match-rules.fixtures';
import { PhasesService } from '../phases/phases.service';
import {
  chain,
  mockCreateTournament,
  mockSupabaseFrom,
  resetHarness,
  service,
} from './organizer-ai-assistant.harness';
import { OrganizerAIAssistantService } from './organizer-ai-assistant.service';
import { readableDraftActions } from './readable-draft';
import { EVENT, seeded } from './readable-draft.fixtures';

/**
 * The assistant and its format cards (S3, Task 6). Marie asks the assistant for "a Swiss open with
 * a bracket": its draft names the card `swiss-single`, and the Tournament is created with that
 * format. A card no one knows, or Custom, is refused at the draft. Asked for a double elimination
 * of a Tournament made with no format ("Pools, then single elimination"), the bracket door refuses,
 * and the draft is marked failed with nothing written.
 */

const tournamentDraft = (format: unknown) => ({
  id: 'draft-1',
  event_id: 'event-1',
  actor_user_id: 'user-1',
  draft_type: 'tournament_config',
  status: 'ready',
  proposed_actions_json: [
    { kind: 'create_tournament', name: 'Swiss Open', slug: 'swiss-open', format },
  ],
  events: { organization_id: 'org-1' },
});

describe('the assistant creates a Tournament on a card', () => {
  beforeEach(resetHarness);

  it('creates it with the format of the card the draft names', async () => {
    mockCreateTournament.mockResolvedValue({ id: 't-created' });
    mockSupabaseFrom.mockImplementation((table: string) =>
      table === 'organizer_ai_assistant_drafts'
        ? chain({ data: tournamentDraft('swiss-single'), error: null })
        : chain(),
    );

    await service().applyDraft('event-1', 'draft-1', 'user-1');

    expect(mockCreateTournament).toHaveBeenCalledWith(
      'event-1',
      expect.objectContaining({ format: withCard(DEFAULT_FORMAT, 'swiss-single') }),
      'user-1',
    );
  });

  it('refuses a card it does not know, and Custom, at the draft', () => {
    const shape = (format: unknown) => {
      const errors: string[] = [];
      (
        service() as unknown as {
          validateActionShape: (action: Record<string, unknown>, errors: string[]) => void;
        }
      ).validateActionShape(
        // A name and a slug Create Tournament's schema takes (2 characters at least, slice S5).
        { kind: 'create_tournament', name: 'Swiss Open', slug: 'swiss-open', format },
        errors,
      );
      return errors;
    };
    expect(shape('swiss-single')).toEqual([]);
    expect(shape(undefined)).toEqual([]);
    expect(shape('custom')).toEqual([expect.stringMatching(/format/i)]);
    expect(shape('round-robin')).toEqual([expect.stringMatching(/format/i)]);
  });

  it('tells the model the six cards, in its contract and in the chat tool', () => {
    const contract = (
      OrganizerAIAssistantService as unknown as { ACTION_CONTRACT: Record<string, string> }
    ).ACTION_CONTRACT['tournament_config'];
    const tool = ORGANIZER_CHAT_TOOLS.find((t) => t.name === 'create_tournament');
    for (const id of FORMAT_CARD_IDS) {
      expect(contract).toContain(id);
      expect(JSON.stringify(tool?.parameters)).toContain(id);
    }
  });

  it('shows the card in the draft the organiser reads, and no card it does not know', async () => {
    const { actions } = await readableDraftActions(seeded().service as never, EVENT, [
      [
        {
          kind: 'create_tournament',
          name: 'Swiss Open',
          slug: 'swiss-open',
          format: 'swiss-single',
        },
        { kind: 'create_tournament', name: 'Odd Open', slug: 'odd-open', format: 'round-robin' },
      ],
    ]);
    expect(actions[0]?.[0]).toMatchObject({ kind: 'create_tournament', format: 'swiss-single' });
    expect(actions[0]?.[1]).not.toHaveProperty('format');
  });
});

describe('the assistant asks a double elimination of a Tournament made with no format', () => {
  const TOURNAMENT = 'c0000000-0000-4000-8000-0000000000c1';

  it('is refused by the bracket door, and the draft is marked failed with nothing written', async () => {
    const supabase = mockSupabase(
      ...withStampedRules({
        organizer_ai_assistant_drafts: {
          rows: [
            {
              id: 'draft-1',
              event_id: 'event-1',
              actor_user_id: 'user-1',
              draft_type: 'bracket_plan',
              status: 'ready',
              proposed_actions_json: [
                { kind: 'generate_bracket', tournamentId: TOURNAMENT, phaseType: 'double_elim' },
              ],
              events: { organization_id: 'org-1' },
            },
          ],
        },
        tournaments: {
          rows: [
            {
              id: TOURNAMENT,
              event_id: 'event-1',
              entrant_kind: 'individual',
              format_json: null,
              events: { organization_id: 'org-1' },
            },
          ],
        },
        phases: { rows: [] },
        audit_log: { rows: [] },
      }),
    );
    const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
    const phases = new PhasesService(
      supabase as never,
      { placeMatches: vi.fn() } as never,
      undefined,
      orgs as never,
    );
    const assistant = new OrganizerAIAssistantService(
      supabase as never,
      {} as never,
      orgs as never,
      {} as never,
      phases,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(assistant.applyDraft('event-1', 'draft-1', 'user-1')).rejects.toMatchObject({
      response: { reason: 'phase_not_in_format', phase: 'double_elim' },
    });
    expect(writesTo(supabase, 'phases')).toEqual([]);
    const drafts = writesTo(supabase, 'organizer_ai_assistant_drafts').map((w) => w.row);
    expect(drafts).toMatchObject([{ status: 'applied' }, { status: 'failed' }]);
  });
});
