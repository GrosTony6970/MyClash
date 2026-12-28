import { ConflictException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { mockSupabase } from '../../common/testing/supabase-chain';
import { SaveProgrammeDto } from './dto/programme.dto';
import { ProgrammeService } from './programme.service';

/**
 * The planner's save (ruling 1859). Marie read the programme this morning, Léa added Lunch since: Marie's
 * save is refused and nothing is written. The comparison, the locks and the write are one database
 * function (`save_programme`, 0356), proved on a real database by `pnpm db:cascade-probe`.
 */
const EVENT = 'event-1';
const POOLS = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
type Bar = SaveProgrammeDto['blocks'][number];
const bar = (id: string, over: Partial<Bar> = {}): Bar => ({
  id,
  dayIndex: 0,
  sortOrder: 4,
  blockType: 'admin',
  label: 'Gear check',
  liceCount: 0,
  startTime: '08:00',
  endTime: '09:00',
  ...over,
});

function planner(answer: { data: unknown; error: unknown }) {
  const stored = {
    id: POOLS,
    event_id: EVENT,
    day_index: 0,
    sort_order: 0,
    block_type: 'admin',
    label: 'Stored',
    competition_round: 1,
    lice_count: 0,
    start_time: '08:00:00',
    end_time: '09:00:00',
  };
  const db = mockSupabase(
    {
      event_programme_configs: { rows: [] },
      event_programme_blocks: { rows: [stored] },
      phases: { rows: [] },
    },
    { save_programme: () => answer as never },
  );
  const service = new ProgrammeService(db as never, {} as never, {} as never);
  vi.spyOn(
    service as never as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  const save = (blocks: Bar[], seen: Bar[]) => service.saveBlocks(EVENT, { blocks, seen }, 'u-1');
  return { db, save };
}
const SAVED = { data: 'saved', error: null };

beforeEach(quietFailedCalls);

describe('saving a programme', () => {
  it('sends the bars, numbered in their order, with the ones the planner read, in one call', async () => {
    const { db, save } = planner(SAVED);
    const blocks = [bar(POOLS, { endTime: '10:00' }), bar('tmp-1-abc', { colorHex: '#336699' })];
    const answer = await save(blocks, [bar(POOLS)]);

    expect(db.rpc).toHaveBeenCalledTimes(1);
    const [name, args] = db.rpc.mock.calls[0]! as [string, Record<string, unknown[]>];
    expect(name).toBe('save_programme');
    const common = {
      day_index: 0,
      block_type: 'admin',
      label: 'Gear check',
      name_kind: null,
      competition_id: null,
      competition_phase: null,
      competition_round: 1,
      workshop_id: null,
      lice_count: 0,
      start_time: '08:00',
    };
    expect(args).toEqual({
      p_event: EVENT,
      // As read: its own place in the list, never renumbered, or an old gap would read as a change.
      p_seen: [{ ...common, id: POOLS, sort_order: 4, end_time: '09:00', color_hex: null }],
      p_bars: [
        { ...common, id: POOLS, sort_order: 0, end_time: '10:00', color_hex: null },
        {
          ...common,
          // An id the browser could not make a UUID is a new bar's.
          id: expect.stringMatching(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
          sort_order: 1,
          end_time: '09:00',
          color_hex: '#336699',
        },
      ],
    });
    // The answer is the programme read back, not what was sent.
    expect(answer.map((block) => block.label)).toEqual(['Stored']);
  });

  it('refuses, by its code, when somebody changed the programme since', async () => {
    const { save } = planner({ data: 'changed', error: null });
    const refusal = await save([bar(POOLS)], []).catch((err: unknown) => err);
    expect(refusal).toBeInstanceOf(ConflictException);
    expect((refusal as ConflictException).getResponse()).toMatchObject({
      code: 'programme_changed',
    });
  });

  it('fails in our words when the database refuses', async () => {
    const { save } = planner({
      data: null,
      error: { code: '40P01', message: 'deadlock detected' },
    });
    const failure = await save([bar(POOLS)], []).catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(OwnWordsError);
    expect((failure as Error).message).toBe(
      'the call of save_programme: deadlock_detected (40P01)',
    );
  });

  it('clears the programme when an empty one is saved over the one read', async () => {
    const { db, save } = planner(SAVED);
    await save([], [bar(POOLS)]);
    expect(db.rpc.mock.calls[0]![1]).toMatchObject({ p_seen: [{ id: POOLS }], p_bars: [] });
  });

  it('takes no save that does not say what it read, nor one with a thousand bars and one', () => {
    const takes = (body: unknown) => SaveProgrammeDto.schema.safeParse(body).success;
    expect(takes({ blocks: [], seen: [] })).toBe(true);
    expect(takes({ blocks: [] })).toBe(false);
    const many = Array.from({ length: 1001 }, () => bar(POOLS));
    expect(takes({ blocks: many, seen: [] })).toBe(false);
    expect(takes({ blocks: [], seen: many })).toBe(false);
  });
});
