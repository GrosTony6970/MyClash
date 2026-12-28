import { describe, expect, it } from 'vitest';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { matchSummaries } from './match-summaries';
import { summarySeed } from './match-summaries.fixtures';

describe('what a summary says of its Event', () => {
  // The pad's protest button goes off when the Event's results are frozen.
  it('the summary says eventOver true for a completed or archived Event, false otherwise', async () => {
    const over = async (status: string) => {
      const seed = { ...summarySeed(), events: { rows: [{ id: 'event-1', status }] } };
      const summaries = await matchSummaries(mockSupabase(seed).service as never, ['pool'], null);
      return summaries.get('pool')?.eventOver;
    };

    expect(await over('completed')).toBe(true);
    expect(await over('archived')).toBe(true);
    expect(await over('running')).toBe(false);
    expect(await over('published')).toBe(false);
  });
});
