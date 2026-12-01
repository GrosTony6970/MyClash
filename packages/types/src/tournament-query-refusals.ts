/**
 * The `code` of the four refusals of the Tournament query panel that a reader meets (ruling 1142):
 * the question is too long, the hourly limit is reached, the organisation has no AI provider, and
 * the settings hold a limit out of range. The API names each in its problem+json body
 * (`apps/api/src/modules/tournament-query/tournament-query.refusals.ts`); web-admin says each in
 * the screen's language (`apps/web-admin/src/lib/tournament-query-refusal.ts`). One list, so a
 * rename lands on both sides.
 */
export const QUERY_REFUSAL_CODES = {
  questionTooLong: 'query_question_too_long',
  rateLimitReached: 'query_rate_limit_reached',
  noAiProvider: 'query_no_ai_provider',
  rateLimitRange: 'query_rate_limit_range',
} as const;
