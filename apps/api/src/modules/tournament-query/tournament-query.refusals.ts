import { BadRequestException, NotFoundException } from '@nestjs/common';
import { QUERY_REFUSAL_CODES } from '@myclash/types/tournament-query-refusals';

/**
 * The four refusals of the Tournament query panel that a reader meets (ruling 1142): the question
 * is too long, the hourly limit is reached, the organisation has no AI provider, and the settings
 * hold a limit out of range. Each carries a `code` in its problem+json body (the list is
 * `@myclash/types/tournament-query-refusals`, shared with web-admin), and web-admin says the
 * sentence in the screen's language. The `message` stays English: it is the fallback for a client
 * that does not know the code.
 *
 * The shared AI refusals (`ai-usage.service.ts`) span every AI feature and stay out.
 */
export const questionTooLong = () =>
  new BadRequestException({
    code: QUERY_REFUSAL_CODES.questionTooLong,
    message: 'Question is too long',
  });

export const rateLimitReached = () =>
  new BadRequestException({
    code: QUERY_REFUSAL_CODES.rateLimitReached,
    message: 'Natural-language query rate limit reached',
  });

export const noAiProvider = () =>
  new NotFoundException({
    code: QUERY_REFUSAL_CODES.noAiProvider,
    message: 'No AI provider configured for this organization',
  });

export const rateLimitRange = () =>
  new BadRequestException({
    code: QUERY_REFUSAL_CODES.rateLimitRange,
    message: 'Rate limit must be between 1 and 500 queries per hour',
  });
