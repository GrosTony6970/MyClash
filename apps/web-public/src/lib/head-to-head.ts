/**
 * The bouts between two fighters (rulings 1740, 1741): where the pages read them, and the read.
 * Outside any `'use client'` part, so the server page and the client parts call the same functions.
 */
import { apiRequest, failureDetail } from '@myclash/api-client';
import type { HeadToHead } from '@myclash/types/head-to-head';

/** The bouts between the two of a bout, red first. */
export function boutHeadToHeadPath(matchId: string): string {
  return `/api/v1/matches/${matchId}/head-to-head`;
}

/** The bouts between two fighters, by the address of each one's public page. */
export function versusPath(slug: string, otherSlug: string): string {
  return `/api/v1/fighters/${encodeURIComponent(slug)}/versus/${encodeURIComponent(otherSlug)}`;
}

/**
 * The answer, or null on a failed read: the page then shows no block, and the log says why. A 404
 * is an API older than the route, or a bout the reader may not see: a warning, not an error.
 */
export async function readHeadToHead(
  apiUrl: string,
  path: string,
  init: Parameters<typeof apiRequest>[2] = {},
): Promise<HeadToHead | null> {
  const result = await apiRequest<HeadToHead>(apiUrl, path, init);
  if (result.ok) return result.data;
  const log = result.kind === 'http' && result.status === 404 ? console.warn : console.error;
  log('[head-to-head] the read failed', { path, why: failureDetail(result) ?? result.kind });
  return null;
}
