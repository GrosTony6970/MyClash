import { describe, expect, it, vi } from 'vitest';
import type { ProgrammeBlock } from '@myclash/types';
import { ANONYMOUS_USER_ID } from '../../common/auth/request-user';
import { mockSupabase, selectsFor, type SupabaseRow } from '../../common/testing/supabase-chain';
import { OrganizationsService } from '../organizations/organizations.service';
import { LiveStateService } from '../schedule/live-state.service';
import { ProgrammeService } from './programme.service';

/**
 * Ruling 75, as every answer carries it. Marie's Longsword has round 1 drawn and round 2 not. Every
 * door that answers a block — the planner's read, Save, a new bar, a rename, a resize, a move and
 * the live page — says round 2's block is estimated and round 1's is not, and names the
 * Tournament. Before, a block moved or saved came back without the mark: it "blinked" off.
 */
const EVENT = '33333333-3333-4333-8333-333333333333';
const ROUND_1 = '00000000-0000-4000-8000-000000000001';
const ROUND_2 = '00000000-0000-4000-8000-000000000002';
const T1 = '11111111-1111-4111-8111-111111111111';

const bar = (id: string, round: number, start: string, end: string): SupabaseRow => ({
  id,
  event_id: EVENT,
  day_index: 0,
  sort_order: round,
  block_type: 'competition',
  label: `Longsword — Pools, round ${round}`,
  competition_id: T1,
  competition_phase: 'pool',
  competition_round: round,
  workshop_id: null,
  lice_count: 1,
  start_time: start,
  end_time: end,
  color_hex: null,
  generated_at: null,
  tournaments: { name: 'Longsword' },
});

function world() {
  return mockSupabase(
    {
      events: {
        rows: [
          {
            id: EVENT,
            start_date: '2026-12-19',
            timezone: 'UTC',
            status: 'published',
            organization_id: 'org-1',
          },
        ],
      },
      tournaments: { rows: [{ id: T1, event_id: EVENT, name: 'Longsword', status: 'running' }] },
      workshops: { rows: [] },
      event_programme_blocks: {
        rows: [bar(ROUND_1, 1, '09:00:00', '12:00:00'), bar(ROUND_2, 2, '13:00:00', '15:00:00')],
      },
      event_programme_configs: { rows: [] },
      lices: { rows: [{ id: 'l1', event_id: EVENT, name: 'Piste 1', sort_order: 0 }] },
      matches: { rows: [] },
      // The drawn parts, as the database answers them: round 1 only (the embed filter is
      // `estimated-parts.test.ts`'s).
      phases: {
        error: null,
        data: [
          { id: 'r1', tournament_id: T1, type: 'pool', round: 1, drawn_at: null },
          { id: 'r2', tournament_id: T1, type: 'pool', round: 2, drawn_at: null },
        ],
      },
    },
    {
      programme_shift_bouts: () => ({ data: 0, error: null }),
      save_programme: () => ({ data: 'saved', error: null }),
    },
  );
}

function programme(db: ReturnType<typeof world>) {
  const service = new ProgrammeService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    {} as never,
  );
  vi.spyOn(
    service as unknown as { assertWriter: () => Promise<void> },
    'assertWriter',
  ).mockResolvedValue(undefined);
  return service;
}

const marks = (blocks: ProgrammeBlock[]) =>
  blocks.map((b) => [b.competitionRound, b.estimated, b.competitionName]);

describe('every answer of a block carries its mark and its Tournament (ruling 75)', () => {
  it("the planner's read", async () => {
    const db = world();
    const blocks = await programme(db).getPlannerBlocks(EVENT, 'user-1');
    expect(marks(blocks)).toEqual([
      [1, false, 'Longsword'],
      [2, true, 'Longsword'],
    ]);
    expect(selectsFor(db.from, 'event_programme_blocks')).toEqual([
      '*, tournaments(name, format_json)',
    ]);
  });

  it("Save's answer", async () => {
    const db = world();
    const sent = (id: string, round: number, start: string, end: string) => ({
      id,
      dayIndex: 0,
      sortOrder: round,
      blockType: 'competition' as const,
      label: `Longsword — Pools, round ${round}`,
      competitionId: T1,
      competitionPhase: 'pool' as const,
      competitionRound: round,
      workshopId: null,
      liceCount: 1,
      startTime: start,
      endTime: end,
      colorHex: null,
    });
    const blocks = await programme(db).saveBlocks(
      EVENT,
      {
        blocks: [sent(ROUND_1, 1, '09:00', '12:00'), sent(ROUND_2, 2, '13:00', '15:00')],
        seen: [],
      },
      'user-1',
    );
    expect(marks(blocks)).toEqual([
      [1, false, 'Longsword'],
      [2, true, 'Longsword'],
    ]);
    expect(selectsFor(db.from, 'event_programme_blocks')).toContain(
      '*, tournaments(name, format_json)',
    );
  });

  it('a resize, a rename and a move answer round 2 still estimated', async () => {
    const db = world();
    const service = programme(db);

    const resized = await service.resizeBlock(EVENT, ROUND_2, { newEndTime: '15:30' }, 'user-1');
    const renamed = await service.updateBlockLabel(EVENT, ROUND_2, { label: 'R2' }, 'user-1');
    const moved = await service.moveBlock(EVENT, ROUND_2, { newStartTime: '13:30' }, 'user-1');

    expect([resized.block, renamed.block, moved.block].map((b) => b.estimated)).toEqual([
      true,
      true,
      true,
    ]);
    expect(new Set(selectsFor(db.from, 'event_programme_blocks'))).toContain(
      '*, tournaments(name, format_json)',
    );
    expect(selectsFor(db.from, 'event_programme_blocks')).not.toContain('*');
  });

  it('the live page reads its block with the same mapper and the same mark', async () => {
    const db = world();
    const live = new LiveStateService(db as never, new OrganizationsService(db as never));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-19T13:30:00Z'));
    try {
      const state = await live.getLiveState(EVENT, { userId: ANONYMOUS_USER_ID, staff: null });
      expect(state.currentBlock).toMatchObject({
        id: ROUND_2,
        estimated: true,
        competitionName: 'Longsword',
        startTime: '13:00',
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
