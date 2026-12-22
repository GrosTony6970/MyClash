import { HttpException } from '@nestjs/common';

/**
 * The code a refusal of ours carries: its `code`, else its `reason`, which most team doors and the
 * settings save give instead (review M1). Null for a refusal with neither, and for any other error. The
 * one reader of both: a caller that reads `code` alone finds none on a team's refusal.
 */
export function refusalCodeOf(error: unknown): string | null {
  if (!(error instanceof HttpException)) return null;
  const { code, reason } = Object(error.getResponse()) as { code?: unknown; reason?: unknown };
  const own = code ?? reason;
  return typeof own === 'string' ? own : null;
}
