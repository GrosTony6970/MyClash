import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { englishName } from './block-row';
import { CreateBlockDto, ProgrammeBlockDto, UpdateBlockLabelDto } from './dto/programme.dto';
import { ProgrammeService } from './programme.service';

/**
 * S4, ruling 85: Suggest stores no name. Marie's lunch bar is saved with its kind ("lunch") and no
 * label, so Léa reads "Lunch break" and Marie "Pause déjeuner". A name Marie types is stored; one
 * she clears goes back to the display name. Undo re-creates a deleted bar that had no name.
 */
const EVENT = 'event-1';
const BAR = '00000000-0000-4000-8000-000000000001';

/** The one stored bar: Suggest's lunch, unless the test hands another. */
function service(bar: Record<string, unknown> = {}) {
  const db = mockSupabase(
    {
      event_programme_configs: { rows: [] },
      tournaments: { rows: [] },
      workshops: { rows: [] },
      event_programme_blocks: {
        rows: [
          {
            id: BAR,
            event_id: EVENT,
            day_index: 0,
            sort_order: 0,
            block_type: 'break',
            label: null,
            name_kind: 'lunch',
            lice_count: 0,
            start_time: '12:00:00',
            end_time: '13:00:00',
            ...bar,
          },
        ],
        returning: { id: BAR },
      },
      phases: { rows: [] },
    },
    { save_programme: () => ({ data: 'saved', error: null }) },
  );
  const programme = new ProgrammeService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    programme as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return { db, programme };
}

const LUNCH = {
  id: BAR,
  dayIndex: 0,
  sortOrder: 0,
  blockType: 'break' as const,
  label: null,
  nameKind: 'lunch' as const,
  liceCount: 0,
  startTime: '12:00',
  endTime: '13:00',
};

describe('a block named at display (ruling 85)', () => {
  it('Save keeps a bar with no name its kind', async () => {
    const { db, programme } = service();
    const [saved] = await programme.saveBlocks(EVENT, { blocks: [LUNCH], seen: [] }, 'u1');
    expect(db.rpc.mock.calls[0]![1]).toMatchObject({
      p_bars: [{ label: null, name_kind: 'lunch' }],
    });
    expect(saved).toMatchObject({ label: null, nameKind: 'lunch' });
    expect(englishName(saved!)).toBe('Lunch break');
  });

  it('Undo re-creates a deleted bar with no name, with its kind', async () => {
    const { db, programme } = service();
    await programme.createBlock(
      EVENT,
      {
        dayIndex: 0,
        blockType: 'break',
        label: null,
        nameKind: 'lunch',
        startTime: '12:00',
        endTime: '13:00',
      } as never,
      'u1',
    );
    const insert = writesTo(db, 'event_programme_blocks').find((w) => w.op === 'insert');
    expect(insert?.row).toMatchObject({ label: null, name_kind: 'lunch' });
  });

  it('a typed name cleared goes back to the display name', async () => {
    const { db, programme } = service();
    await programme.updateBlockLabel(EVENT, BAR, { label: null }, 'u1');
    expect(writesTo(db, 'event_programme_blocks')[0]?.row).toEqual({ label: null });
  });

  // 0323's `event_programme_blocks_named` refused it at the write: a 500 on Save, a 404 here.
  it('a bar of the organiser with no kind keeps a name: clearing it is refused, nothing written', async () => {
    const { db, programme } = service({ block_type: 'admin', label: 'Photos', name_kind: null });
    await expect(programme.updateBlockLabel(EVENT, BAR, { label: null }, 'u1')).rejects.toThrow(
      expect.objectContaining({ status: 400 }),
    );
    expect(writesTo(db, 'event_programme_blocks')).toEqual([]);
  });
});

describe('the DTOs take a block with no name', () => {
  const parse = (
    dto: { schema: { safeParse: (v: unknown) => { success: boolean } } },
    v: unknown,
  ) => dto.schema.safeParse(v).success;

  it('Save: no name with a kind; a blank name is refused, never stored', () => {
    expect(parse(ProgrammeBlockDto, LUNCH)).toBe(true);
    expect(parse(ProgrammeBlockDto, { ...LUNCH, label: '   ' })).toBe(false);
    expect(parse(ProgrammeBlockDto, { ...LUNCH, nameKind: 'nap' })).toBe(false);
  });

  it('no name only on a block that names itself: a competition block or a bar with a kind', () => {
    const pools = { ...LUNCH, blockType: 'competition', nameKind: null, competitionPhase: 'pool' };
    expect(parse(ProgrammeBlockDto, pools)).toBe(true);
    expect(parse(ProgrammeBlockDto, { ...LUNCH, blockType: 'admin', nameKind: null })).toBe(false);
    expect(parse(ProgrammeBlockDto, { ...LUNCH, nameKind: undefined })).toBe(false);
    const bar = {
      dayIndex: 0,
      blockType: 'admin',
      label: null,
      startTime: '10:00',
      endTime: '10:15',
    };
    expect(parse(CreateBlockDto, bar)).toBe(false);
    expect(parse(CreateBlockDto, { ...bar, label: 'Photos' })).toBe(true);
  });

  it('a new bar and a rename take no name too', () => {
    expect(
      parse(CreateBlockDto, {
        dayIndex: 0,
        blockType: 'break',
        label: null,
        nameKind: 'break',
        startTime: '10:00',
        endTime: '10:15',
      }),
    ).toBe(true);
    expect(parse(UpdateBlockLabelDto, { label: null })).toBe(true);
  });
});
