import { ServiceUnavailableException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietDatabaseLog } from '../../common/testing/quiet-database-log';
import { mockSupabase, writesTo, type TableSeed } from '../../common/testing/supabase-chain';
import { BudgetExceededException } from '../ai-usage/budget-exceeded.exception';
import { SpendCapExceededException } from '../ai-usage/spend-cap.exception';
import { OrganizerChatService } from './organizer-chat.service';

/**
 * Every note the organiser chat writes into a conversation is in the language of the screen that
 * sent the message or the decision (hard rule 6, rulings 1172, 1173). Léa's screen is in French.
 * A refusal by an AI spending limit is found by its code and names the limit she can raise.
 */

const EVENT = 'event-1';

function chatWorld(generateWithCap = vi.fn(), settings: TableSeed = { rows: [] }) {
  const supabase = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-1', name: 'Spring Open' }] },
    organization_ai_settings: settings,
    organization_ai_keys: { rows: [{ id: 'k1', organization_id: 'org-1', is_active: true }] },
    organizer_chat_conversations: { rows: [{ id: 'chat-1', event_id: EVENT, title: null }] },
    organizer_chat_messages: { rows: [], returning: { id: 'm-1' } },
    organizer_ai_assistant_drafts: {
      rows: [{ id: 'd-1', conversation_id: 'chat-1', event_id: EVENT }],
    },
  });
  const assistant = {
    draftsById: vi.fn(async () => new Map()),
    applyDraft: vi.fn(async () => ({ applied: true })),
    updateDraft: vi.fn(async () => ({})),
  };
  const service = new OrganizerChatService(
    supabase as never,
    { generateWithCap } as never,
    { assertOrgRole: vi.fn(async () => undefined) } as never,
    assistant as never,
    {} as never,
    { isEnabled: vi.fn(async () => false) } as never,
  );
  return { supabase, service };
}

/** The note the chat wrote: its last assistant message. */
const lastNote = (supabase: ReturnType<typeof chatWorld>['supabase']) =>
  (
    writesTo(supabase, 'organizer_chat_messages')
      .map((w) => w.row as { role: string; content: string | null })
      .filter((row) => row.role === 'assistant')
      .at(-1) ?? null
  )?.content;

describe('the organiser chat’s notes are in the screen’s language', () => {
  it.each([
    [
      'the key budget',
      new BudgetExceededException('organization-key'),
      'Cet appel dépasserait le budget IA de votre clé.',
    ],
    [
      'the organisation budget',
      new BudgetExceededException('organization'),
      "Cet appel dépasserait le budget IA de l'organisation.",
    ],
    [
      'the platform budget',
      new BudgetExceededException('platform'),
      'Cet appel dépasserait le budget IA de la plateforme.',
    ],
    [
      'the Event cap',
      new SpendCapExceededException(),
      'Cet appel dépasserait le plafond IA de cet événement.',
    ],
    [
      'the switched-off AI',
      new ServiceUnavailableException('AI features are disabled for this organization'),
      "Les fonctions d'IA sont désactivées pour le moment.",
    ],
    [
      'a call that failed',
      new Error('provider down'),
      "L'assistant n'a pas pu traiter cette demande pour le moment.",
    ],
  ])('says %s in French', async (_case, refusal, note) => {
    const { supabase, service } = chatWorld(vi.fn().mockRejectedValue(refusal));
    const notices: string[] = [];

    await service.sendMessage(EVENT, 'chat-1', 'user-1', 'Combien de poules ?', 'fr', (e) => {
      if (e.type === 'notice') notices.push(e.content);
    });

    expect(lastNote(supabase)).toBe(note);
    expect(notices).toEqual([note]);
  });

  it('says the same refusal in English on an English screen', async () => {
    const { supabase, service } = chatWorld(
      vi.fn().mockRejectedValue(new SpendCapExceededException()),
    );
    await service.sendMessage(EVENT, 'chat-1', 'user-1', 'How many pools?', 'en');
    expect(lastNote(supabase)).toBe("This call would go over this Event's AI cap.");
  });

  // Ruling 1162: a chat the organisation switched off is never read as "on" on a blip.
  it('refuses the message, before any call, when the chat switch cannot be read', async () => {
    quietDatabaseLog();
    const generateWithCap = vi.fn();
    const { service } = chatWorld(generateWithCap, {
      data: null,
      error: { message: 'relation down' },
    });
    const failure = await service.sendMessage(EVENT, 'chat-1', 'user-1', 'Hi', 'fr').then(
      () => null,
      (e: unknown) => e,
    );
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe('the read of organization_ai_settings: no code');
    expect(generateWithCap).not.toHaveBeenCalled();
  });

  it('says a confirmed and a dismissed proposal in French', async () => {
    const { supabase, service } = chatWorld();
    await service.confirmProposal(EVENT, 'chat-1', 'd-1', 'user-1', 'fr');
    expect(lastNote(supabase)).toBe("C'est fait : l'action proposée a été appliquée.");
    await service.rejectProposal(EVENT, 'chat-1', 'd-1', 'user-1', 'fr');
    expect(lastNote(supabase)).toBe("L'action proposée a été écartée.");
  });
});
