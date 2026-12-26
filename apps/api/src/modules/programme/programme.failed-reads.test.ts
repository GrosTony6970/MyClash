import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { failCall } from '../../common/testing/failing-call';
import { mockSupabase, type SupabaseRow } from '../../common/testing/supabase-chain';
import { ProgrammeService } from './programme.service';

/**
 * A database call of the planner that fails is said (A4-15 of the review of 2026-12-25). Fifteen were not
 * looked at: an empty Pool list laid no bout and answered "generated", and a bar whose write had failed was
 * answered as moved, with its new hours, beside bouts that had moved.
 */
beforeEach(quietFailedCalls);

const bar: SupabaseRow = {
  id: 'lunch',
  event_id: 'event-1',
  day_index: 0,
  sort_order: 0,
  block_type: 'break',
  label: 'Lunch',
  name_kind: null,
  competition_id: null,
  competition_phase: null,
  competition_round: 1,
  workshop_id: null,
  lice_count: 0,
  start_time: '12:00',
  end_time: '13:00',
  color_hex: null,
  generated_at: null,
  tournaments: null,
};
const tables = () => ({
  event_programme_blocks: { rows: [bar] },
  events: { rows: [{ id: 'event-1', start_date: '2026-12-13', timezone: 'UTC' }] },
  tournaments: { rows: [] },
  phases: { rows: [] },
});
function serviceOver(supabase: ReturnType<typeof mockSupabase>) {
  const service = new ProgrammeService(supabase as never, {} as never, {} as never);
  vi.spyOn(
    service as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return service;
}
const move = (supabase: ReturnType<typeof mockSupabase>) =>
  serviceOver(supabase).moveBlock('event-1', 'lunch', { newStartTime: '14:00' }, 'user-1');

describe('moving a bar', () => {
  it('fails when the bar could not be written: it is never answered as moved', async () => {
    const supabase = mockSupabase(tables());
    const failed = failCall(supabase.from, { table: 'event_programme_blocks', verb: 'update' });
    await expect(move(supabase)).rejects.toThrow('the write of event_programme_blocks');
    expect(failed()).toBe(true);
  });

  it('fails, and writes nothing, when the bouts that move with it could not be read', async () => {
    const supabase = mockSupabase({
      ...tables(),
      tournaments: { data: null, error: { message: 'statement timeout' } },
    });
    await expect(move(supabase)).rejects.toThrow('the read of tournaments');
    expect(supabase.writes).toEqual([]);
  });
});

it('no file of the planner reads a database answer without its error', () => {
  const unread = readdirSync(__dirname)
    .filter((file) => file.endsWith('.ts') && !/\.(test|fixtures)\.ts$/.test(file))
    .flatMap((file) =>
      [
        ...readFileSync(join(__dirname, file), 'utf8').matchAll(
          /const \{([^}]*\bdata\b[^}]*)\} = await/g,
        ),
      ]
        .filter(([, names]) => !/\berror\b/.test(names!))
        .map(([line]) => `${file}: ${line}`),
    );
  expect(unread).toEqual([]);
});
