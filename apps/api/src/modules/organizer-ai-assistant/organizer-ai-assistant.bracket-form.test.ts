import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import {
  chain,
  mockGenerateBracket,
  mockSupabaseFrom,
  resetHarness,
  service,
  TOURNAMENT_1,
} from './organizer-ai-assistant.harness';

const POOL_PHASE = 'f0000000-0000-4000-8000-000000000001';

/** A ready bracket draft of one `generate_bracket` action with `fields`; its rows record writes. */
function bracketDraft(fields: Record<string, unknown>) {
  const drafts = chain({
    data: {
      id: 'draft-1',
      event_id: 'event-1',
      draft_type: 'bracket_plan',
      status: 'ready',
      proposed_actions_json: [{ kind: 'generate_bracket', tournamentId: TOURNAMENT_1, ...fields }],
      updated_at: '2026-12-11T09:00:00.000Z',
      events: { organization_id: 'org-1' },
    },
  });
  const tournaments = Object.assign(
    Promise.resolve({ data: [{ id: TOURNAMENT_1 }], error: null }),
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

/** Each field the bracket form refuses, with a value it refuses and the field's words. */
const REFUSED: Array<[string, Record<string, unknown>, string, string]> = [
  ['a qualify count of 0', { qualifyCount: 0 }, 'qualifyCount', 'qualify count'],
  ['a bracket size of 8.5', { bracketSize: 8.5 }, 'bracketSize', 'bracket size'],
  ['a format the form has not', { phaseType: 'triple_elim' }, 'phaseType', 'bracket format'],
  ['a Pool phase that is no id', { poolPhaseId: 'pools' }, 'poolPhaseId', 'Pool phase'],
];

const sentence = (words: string) =>
  `The ${words} in this bracket draft does not fit the bracket form.`;

/**
 * Apply read a bracket draft's numbers by hand: a qualify count of 0 reached Generate, which
 * answered "Need at least 2 fighters" with six in and closed the draft (ruling 997). The draft
 * now gets the bracket form's rules when it is saved, and again at Apply before the claim: a
 * refused draft stays open, and its refusal names the field by a code the screen words.
 */
describe('OrganizerAIAssistantService.applyDraft, a bracket draft against the form', () => {
  beforeEach(resetHarness);

  it.each(REFUSED)(
    'refuses %s by its code and field before the claim, and generates nothing',
    async (_case, fields, field, words) => {
      const drafts = bracketDraft(fields);

      const refusal = service().applyDraft('event-1', 'draft-1', 'user-1');

      await expect(refusal).rejects.toThrow(BadRequestException);
      const response = await refusal.catch((error: BadRequestException) => error.getResponse());
      expect(response).toEqual({ code: 'bracket_draft_invalid', message: sentence(words), field });
      expect(mockGenerateBracket).not.toHaveBeenCalled();
      // No claim, no failure mark: the draft is still open.
      expect(drafts.update).not.toHaveBeenCalled();
    },
  );

  it('hands the door a draft that fits, as the form would; a null field is left out', async () => {
    mockGenerateBracket.mockResolvedValue({ phaseId: 'phase-1' });
    bracketDraft({
      phaseType: 'single_elim',
      qualifyCount: 8,
      bracketSize: null,
      poolPhaseId: POOL_PHASE,
    });

    await service().applyDraft('event-1', 'draft-1', 'user-1');

    expect(mockGenerateBracket.mock.calls).toEqual([
      [
        TOURNAMENT_1,
        { phaseType: 'single_elim', qualifyCount: 8, poolPhaseId: POOL_PHASE },
        false,
        'user-1',
      ],
    ]);
  });
});

describe('OrganizerAIAssistantService.createDraftFromAction, a bracket draft against the form', () => {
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
      const action = { kind: 'generate_bracket', tournamentId: TOURNAMENT_1, ...fields };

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
