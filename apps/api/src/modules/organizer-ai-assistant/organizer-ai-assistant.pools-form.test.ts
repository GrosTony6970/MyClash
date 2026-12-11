import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import {
  chain,
  mockGeneratePools,
  mockSupabaseFrom,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';

/** A ready Pools draft of one `generate_pools` action with `fields`; its rows record writes. */
function poolsDraft(fields: Record<string, unknown>) {
  const drafts = chain({
    data: {
      id: 'draft-1',
      event_id: 'event-1',
      draft_type: 'pool_plan',
      status: 'ready',
      proposed_actions_json: [{ kind: 'generate_pools', tournamentId: TOURNAMENT_1, ...fields }],
      updated_at: '2026-12-11T09:00:00.000Z',
      events: { organization_id: 'org-1' },
    },
  });
  const tournaments = Object.assign(
    Promise.resolve({ data: [{ id: TOURNAMENT_1, entrant_kind: 'individual' }], error: null }),
    {
      select: vi.fn(() => tournaments),
      eq: vi.fn(() => tournaments),
      in: vi.fn(() => tournaments),
    },
  );
  mockSupabaseFrom.mockImplementation((table: string) => {
    if (table === 'tournaments') return tournaments;
    return table === 'organizer_ai_assistant_drafts' ? drafts : chain();
  });
  return drafts;
}

/** Each number the Pools form refuses, with a value it refuses and the number's words. */
const REFUSED: Array<[string, Record<string, unknown>, string, string]> = [
  ['0 Pools', { poolCount: 0 }, 'poolCount', 'number of Pools'],
  ['Pools of 8.5', { targetSize: 8.5 }, 'targetSize', 'Pool size'],
  ['Pools of 30', { targetSize: 30 }, 'targetSize', 'Pool size'],
  ['a draw number of 1.5', { poolCount: 2, seed: 1.5 }, 'seed', 'draw number'],
];

const sentence = (words: string) => `The ${words} in this Pools draft does not fit the Pools form.`;

/**
 * Apply read a Pools draft's numbers by hand: 0 Pools or Pools of 8.5 reached the Pool door,
 * which the HTTP route's schema never lets them reach. The draft now gets the Pools form's rules
 * when it is saved, and again at Apply before the claim: a refused draft stays open (ruling 997),
 * and its refusal names the number by a code the screen words.
 */
describe('OrganizerAIAssistantService.applyDraft, a Pools draft against the form', () => {
  beforeEach(resetHarness);

  it.each(REFUSED)(
    'refuses %s by its code and field before the claim, and generates nothing',
    async (_case, fields, field, words) => {
      const drafts = poolsDraft(fields);

      const refusal = service().applyDraft('event-1', 'draft-1', 'user-1');

      await expect(refusal).rejects.toThrow(BadRequestException);
      const response = await refusal.catch((error: BadRequestException) => error.getResponse());
      expect(response).toEqual({ code: 'pools_draft_invalid', message: sentence(words), field });
      expect(mockGeneratePools).not.toHaveBeenCalled();
      // No claim, no failure mark: the draft is still open.
      expect(drafts.update).not.toHaveBeenCalled();
    },
  );

  it('hands the door the numbers that fit, as the form would; a null one is left out', async () => {
    mockGeneratePools.mockResolvedValue({ poolCount: 3, outFollowFailed: false });
    poolsDraft({ poolCount: 3, targetSize: null, seed: 7, enforceSkillBalance: false });

    await service().applyDraft('event-1', 'draft-1', 'user-1');

    expect(mockGeneratePools.mock.calls).toEqual([
      [
        TOURNAMENT_1,
        {
          poolCount: 3,
          enforceSkillBalance: false,
          seed: 7,
          discardScoredResults: 0,
        },
        false,
        'user-1',
      ],
    ]);
  });
});

describe('OrganizerAIAssistantService.createDraftFromAction, a Pools draft against the form', () => {
  beforeEach(resetHarness);

  it.each(REFUSED)(
    'saves a draft with %s as failed, in our words',
    async (_case, fields, _f, words) => {
      const supabase = mockSupabase({
        events: { rows: [{ id: 'event-1', organization_id: 'org-1', name: 'Spring Open' }] },
        tournaments: {
          rows: [{ id: TOURNAMENT_1, event_id: 'event-1', entrant_kind: 'individual' }],
        },
        organizer_ai_assistant_drafts: { rows: [], returning: { id: 'draft-1' } },
        audit_log: { data: null, error: null },
      });
      mockSupabaseFrom.mockImplementation((table: string) => supabase.from(table));
      const action = { kind: 'generate_pools', tournamentId: TOURNAMENT_1, ...fields };

      await service().createDraftFromAction('event-1', 'user-1', [action], { source: 'chat' });

      const [insert] = writesTo(supabase, 'organizer_ai_assistant_drafts');
      expect(insert?.row).toMatchObject({
        status: 'failed',
        error: expect.stringContaining(sentence(words)),
        validation_state: { ok: false, errors: expect.arrayContaining([sentence(words)]) },
      });
    },
  );
});
