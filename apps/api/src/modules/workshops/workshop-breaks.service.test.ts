/**
 * workshop-breaks.service.test.ts
 *
 * Pins the workshop-only break store:
 *   - createWorkshopBreak rejects end ≤ start.
 *   - createWorkshopBreak writes the snake_case columns (day_index,
 *     start_time, end_time, label).
 */

import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { WorkshopsService } from './workshops.service';

type Resp = { data: unknown; error: { message: string } | null };

function buildSupabase(captures: Record<string, unknown[]>) {
  const eventsApi: Record<string, unknown> = {};
  Object.assign(eventsApi, {
    select: vi.fn(() => eventsApi),
    eq: vi.fn(() => eventsApi),
    maybeSingle: vi.fn(() =>
      Promise.resolve({ data: { organization_id: 'org-1' }, error: null } as Resp),
    ),
  });
  const breaksApi: Record<string, unknown> = {};
  Object.assign(breaksApi, {
    insert: vi.fn((payload: unknown) => {
      (captures['insert'] ??= []).push(payload);
      return {
        select: vi.fn(() => ({
          single: vi.fn(() => Promise.resolve({ data: { id: 'b-1' }, error: null } as Resp)),
        })),
      };
    }),
  });
  // Shape matches SupabaseService: the service reads `this.supabase.service.from`.
  // The hours of the day: none stored, so 08:00 to 19:00.
  const sheetApi = mockSupabase({ event_programme_configs: { rows: [] } }).service;
  return {
    service: {
      from: vi.fn((table: string) => {
        if (table === 'event_programme_configs') return sheetApi.from(table);
        return table === 'events' ? eventsApi : breaksApi;
      }),
    },
  };
}

const makeSvc = (supabase: unknown) =>
  new WorkshopsService(
    supabase as never,
    { scheduleWorkshopSessionStarting: vi.fn() } as never,
    { workshopCancelled: vi.fn() } as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    { hiddenWorkshopGlobalPersonIds: vi.fn().mockResolvedValue(new Set<string>()) } as never,
    { scheduleWorkshopStarting: vi.fn() } as never,
  );

describe('WorkshopsService — workshop breaks', () => {
  it('rejects a break whose end is not after its start', async () => {
    const svc = makeSvc(buildSupabase({}));
    await expect(
      svc.createWorkshopBreak('event-1', { startTime: '13:00', endTime: '12:00' }, 'user-1'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  describe('outside the hours of its day (ruling 1878)', () => {
    const world = (start_time: string, end_time: string) => {
      const db = mockSupabase({
        events: { rows: [{ id: 'event-1', organization_id: 'org-1' }] },
        event_programme_configs: { rows: [] },
        workshop_breaks: {
          rows: [{ id: 'b-1', event_id: 'event-1', day_index: 0, start_time, end_time }],
        },
      });
      return { db, svc: makeSvc(db) };
    };
    const refused = {
      response: { code: 'outside_day_hours', thing: { kind: 'break' }, hold: { end: '20:00' } },
    };

    it('is neither made nor moved there', async () => {
      const { db, svc } = world('12:00', '13:00');
      const late = { startTime: '18:30', endTime: '19:30' };
      await expect(svc.createWorkshopBreak('event-1', late, 'user-1')).rejects.toMatchObject(
        refused,
      );
      await expect(
        svc.updateWorkshopBreak('b-1', { endTime: '19:30' }, 'user-1'),
      ).rejects.toMatchObject(refused);
      expect(db.writes).toEqual([]);
    });

    it('keeps its time there when only its name changes', async () => {
      const { db, svc } = world('19:00', '20:00');
      await svc.updateWorkshopBreak('b-1', { label: 'Dinner', startTime: '19:00' }, 'user-1');
      expect(writesTo(db, 'workshop_breaks')).toHaveLength(1);
    });
  });

  it('inserts the snake_case columns for a valid break', async () => {
    const captures: Record<string, unknown[]> = {};
    const svc = makeSvc(buildSupabase(captures));

    await svc.createWorkshopBreak(
      'event-1',
      { dayIndex: 1, startTime: '12:00', endTime: '13:00', label: 'Lunch' },
      'user-1',
    );

    expect(captures['insert']?.[0]).toMatchObject({
      event_id: 'event-1',
      day_index: 1,
      start_time: '12:00',
      end_time: '13:00',
      label: 'Lunch',
    });
  });

  it('persists the chosen colour', async () => {
    const captures: Record<string, unknown[]> = {};
    const svc = makeSvc(buildSupabase(captures));

    await svc.createWorkshopBreak(
      'event-1',
      { startTime: '12:00', endTime: '13:00', color: '#f59e0b' },
      'user-1',
    );

    expect(captures['insert']?.[0]).toMatchObject({ color: '#f59e0b' });
  });
});
