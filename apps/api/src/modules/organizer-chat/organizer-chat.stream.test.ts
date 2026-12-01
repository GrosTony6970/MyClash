import 'reflect-metadata';
import { BadRequestException, Logger, type ArgumentMetadata } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { captureApiException } from '../../common/observability/sentry';
import { ZodOrClassValidationPipe } from '../../common/zod-or-class-validation.pipe';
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

// The note of a decision is written in this language: a client that forgets it is refused, as a
// message without one is, and never answered in English.
describe('the language of a decision on a proposal', () => {
  const pipe = new ZodOrClassValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });
  const query = (door: 'confirmProposal' | 'rejectProposal'): ArgumentMetadata => ({
    type: 'query',
    metatype: (
      Reflect.getMetadata('design:paramtypes', OrganizerChatController.prototype, door) as unknown[]
    )[4] as ArgumentMetadata['metatype'],
    data: '',
  });

  it.each(['confirmProposal', 'rejectProposal'] as const)(
    '%s: required, en or fr',
    async (door) => {
      for (const locale of ['en', 'fr']) {
        await expect(pipe.transform({ locale }, query(door))).resolves.toEqual({ locale });
      }
      for (const asked of [{}, { locale: '' }, { locale: 'de' }, { locale: ['en', 'fr'] }]) {
        await expect(pipe.transform(asked, query(door))).rejects.toThrow(BadRequestException);
      }
    },
  );

  it.each(['confirmProposal', 'rejectProposal'] as const)('%s hands it on', async (door) => {
    const chat = { [door]: vi.fn().mockResolvedValue({}) };
    const supabase = { getAuthUser: vi.fn(async () => ({ id: 'user-1' })) };
    const controller = new OrganizerChatController(chat as never, supabase as never);

    await controller[door](
      'event-1',
      'chat-1',
      'draft-1',
      { headers: { authorization: 'Bearer t' } } as never,
      { locale: 'fr' },
    );

    expect(chat[door]).toHaveBeenCalledWith('event-1', 'chat-1', 'draft-1', 'user-1', 'fr');
  });
});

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
