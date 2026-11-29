import { vi } from 'vitest';
import { TOURNAMENT_VISIBILITY_SELECT } from '../../common/auth/competition-visibility';

export const tournamentId = '00000000-0000-4000-8000-000000000001';
export const eventId = '00000000-0000-4000-8000-000000000002';
export const orgId = '00000000-0000-4000-8000-000000000003';
export const userId = '00000000-0000-4000-8000-000000000004';

/** What the double is asked to hold (`makeSupabase`). */
interface Options {
  tournamentStatus?: string;
  answers?: Record<string, unknown>;
  entrantKind?: string;
}

/** What the `tournaments` table answers: the public gate's read, or the panel's context read. */
function tournamentRow(selected: string, options: Options) {
  if (selected === TOURNAMENT_VISIBILITY_SELECT) {
    const events = { id: eventId, status: 'published', organization_id: orgId };
    const status = options.tournamentStatus ?? 'published';
    return { status, events: { ...events, event_kind: 'standard' } };
  }
  return {
    id: tournamentId,
    event_id: eventId,
    name: 'Longsword Open',
    weapon: 'Longsword',
    entrant_kind: options.entrantKind ?? 'individual',
    events: { organization_id: orgId, timezone: 'Europe/Paris' },
  };
}

/**
 * The service's Supabase double. `tournamentStatus` is what the public Tournament gate reads;
 * `answers` replaces the `maybeSingle` row of a table; `entrantKind` is the Tournament's stored kind
 * (individual by default). `touched` lists every table read, in order.
 */
export function makeSupabase(options: Options = {}) {
  const queries: Array<{ table: string; op: string; payload?: unknown }> = [];
  const touched: string[] = [];
  const answers: Record<string, unknown> = {
    tournament_query_settings: null,
    organization_ai_settings: { provider: 'openai' },
    organization_ai_keys: { id: 'k1' },
    ...options.answers,
  };
  const from = vi.fn((table: string) => {
    let selected = '';
    touched.push(table);
    const chain = {
      select: vi.fn((columns?: string) => {
        selected = columns ?? '';
        return chain;
      }),
      insert: vi.fn((payload?: unknown) => {
        queries.push({ table, op: 'insert', payload });
        return chain;
      }),
      eq: vi.fn(() => chain),
      gte: vi.fn(() => chain),
      order: vi.fn(() => chain),
      limit: vi.fn(() => chain),
      // The hourly rate limit counts rows in JS (aggregates are off in PostgREST).
      // An empty page is no queries this hour.
      range: vi.fn(async () => ({ data: [], error: null })),
      maybeSingle: vi.fn(async () => {
        if (table === 'tournaments') {
          return { data: tournamentRow(selected, options), error: null };
        }
        return { data: answers[table] ?? null, error: null };
      }),
      single: vi.fn(async () => {
        if (table === 'tournament_query_history') return { data: { count: 0 }, error: null };
        return { data: null, error: null };
      }),
    };
    return chain;
  });

  return { service: { from }, queries, touched };
}
