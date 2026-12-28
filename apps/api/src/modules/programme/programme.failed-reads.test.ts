import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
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
const waitingBout: SupabaseRow = {
  id: 'bout-1',
  phase_id: 'ph-1',
  status: 'scheduled',
  scheduled_at: '2026-12-13T12:30:00.000Z',
  label: 'L1-P1-M01',
};
const tables = () => ({
  event_programme_configs: { rows: [] },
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

  it('says that the bar could not be read, not that there is none', async () => {
    const supabase = mockSupabase(tables());
    failCall(supabase.from, { table: 'event_programme_blocks', verb: 'select' });
    await expect(move(supabase)).rejects.toThrow('the read of event_programme_blocks');
    await expect(
      move(mockSupabase({ ...tables(), event_programme_blocks: { rows: [] } })),
    ).rejects.toThrow('Block lunch not found');
  });

  it('is not answered as done for a bar somebody deleted meanwhile', async () => {
    const supabase = mockSupabase(tables());
    const gone = { data: null, error: null };
    failCall(supabase.from, { table: 'event_programme_blocks', verb: 'update', answer: gone });
    await expect(move(supabase)).rejects.toThrow('Block lunch not found');
  });

  // Bob moves or deletes Lunch while the bouts of Alice's move are read. The bouts must not go alone.
  it.each([
    ['deleted', [], 'Block lunch not found'],
    ['moved', [{ ...bar, start_time: '11:00' }], 'Somebody moved block lunch meanwhile'],
  ])('writes nothing when somebody %s the bar while the day was read', async (_, now, said) => {
    const supabase = mockSupabase({
      ...tables(),
      tournaments: { rows: [{ id: 't-1', event_id: 'event-1' }] },
      phases: { rows: [{ id: 'ph-1', tournament_id: 't-1' }] },
      matches: { rows: [waitingBout] },
    });
    const answer = { data: now, error: null };
    failCall(supabase.from, { table: 'event_programme_blocks', verb: 'select', nth: 2, answer });
    const refused = await move(supabase).catch((err: HttpException) => err);
    expect((refused as HttpException).message).toContain(said);
    expect((refused as HttpException).getResponse()).toMatchObject({ code: 'bar_changed' });
    expect(supabase.service.rpc).not.toHaveBeenCalled();
    expect(supabase.writes).toEqual([]);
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

const resize = (service: ProgrammeService) =>
  service.resizeBlock('event-1', 'lunch', { newEndTime: '14:00' }, 'user-1');
const rename = (service: ProgrammeService) =>
  service.updateBlockLabel('event-1', 'lunch', { label: 'Repas' }, 'user-1');

describe.each([
  ['resizing', resize],
  ['renaming', rename],
])('%s a bar', (_, change) => {
  it('says that the write failed, not that there is no bar', async () => {
    const supabase = mockSupabase(tables());
    failCall(supabase.from, { table: 'event_programme_blocks', verb: 'update' });
    await expect(change(serviceOver(supabase))).rejects.toThrow(
      'the write of event_programme_blocks',
    );
  });

  it('says that the bar is gone when somebody deleted it meanwhile', async () => {
    const supabase = mockSupabase(tables());
    const gone = { data: null, error: null };
    failCall(supabase.from, { table: 'event_programme_blocks', verb: 'update', answer: gone });
    await expect(change(serviceOver(supabase))).rejects.toThrow('Block lunch not found');
  });
});

// The shape the fifteen had, `const { data } = await …`. An answer kept whole, or a bare write, is for the
// reader of the diff.
it('no file of the planner takes the rows of a database answer without its error', () => {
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
