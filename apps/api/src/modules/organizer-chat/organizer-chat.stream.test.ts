import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { SpendCapExceededException } from '../ai-usage/spend-cap.exception';
import { OrganizerChatController } from './organizer-chat.controller';

vi.mock('../../common/observability/sentry', () => ({ captureApiException: vi.fn() }));

/**
 * The chat's stream answers its headers before the turn runs, so the exception filter cannot
 * answer a failure: the stream's own error frame used to send `e.message`, which past the filter's
 * scrub could be the database's own text (a draft's read, `readable-draft.ts`). It now sends what
 * the filter would send, and a fault is reported as the filter would report it (ruling 1175).
 */
const DB_TEXT = 'duplicate key value violates unique constraint "drafts_pkey" for lea@example.com';

async function streamOf(failure: unknown) {
  const written: string[] = [];
  const raw = {
    writableEnded: false,
    setHeader: vi.fn(),
    flushHeaders: vi.fn(),
    write: vi.fn((chunk: string) => written.push(chunk)),
    end: vi.fn(),
  };
  const chat = { sendMessage: vi.fn().mockRejectedValue(failure) };
  const supabase = { getAuthUser: vi.fn(async () => ({ id: 'user-1' })) };
  const controller = new OrganizerChatController(chat as never, supabase as never);
  await controller.sendMessageStream(
    'event-1',
    'chat-1',
    { content: 'Hi', locale: 'fr' },
    { headers: { authorization: 'Bearer t' }, url: '/api/v1/x', method: 'POST' } as never,
    { raw, hijack: vi.fn() } as never,
  );
  return written
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)) as Record<string, unknown>);
}

describe('the chat stream’s error frame', () => {
  it('sends the scrubbed fault, never the error’s own text, and reports it', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const fault = new Error(DB_TEXT);

    const frames = await streamOf(fault);

    expect(frames).toEqual([
      {
        type: 'error',
        status: 500,
        code: 'INTERNAL_SERVER_ERROR',
        detail: 'Internal server error',
      },
    ]);
    expect(captureApiException).toHaveBeenCalledWith(fault, expect.any(Object));
  });

  it('sends a refusal’s code and details, so the page names the limit, and does not report it', async () => {
    vi.mocked(captureApiException).mockClear();

    const frames = await streamOf(new SpendCapExceededException());

    expect(frames).toEqual([
      {
        type: 'error',
        status: 402,
        code: 'ai_budget_exceeded',
        detail: "This call would go over this Event's AI cap.",
        details: { limit: 'event' },
      },
    ]);
    expect(captureApiException).not.toHaveBeenCalled();
  });
});
