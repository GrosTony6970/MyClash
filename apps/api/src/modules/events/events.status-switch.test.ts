/**
 * The Publish and Unpublish buttons write only from the status the switch allows (slice S3, review
 * B1). Marie opened the Lyon Open's page while it was a draft. It started at midnight. Her Publish
 * in the morning must not set a running Event back to published, and Claude's Apply, which reads
 * the Event and then writes, must not either when the Event starts between the two.
 */
import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import {
  filtersFor,
  mockSupabase,
  selectsFor,
  writesTo,
  type TableSeed,
} from '../../common/testing/supabase-chain';
import { EventsService } from './events.service';

const EVENT = 'e-lyon';

function setup(events: TableSeed) {
  const db = mockSupabase({ events, tournaments: { rows: [] } });
  const service = new EventsService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    { lockedDutiesPublished: vi.fn(), organizerPublishedEvent: vi.fn() } as never,
    {} as never,
  );
  return { db, service };
}

const row = (status: string, firstPublishedAt: string | null = null) => ({
  id: EVENT,
  organization_id: 'org-a',
  status,
  event_kind: 'standard',
  first_published_at: firstPublishedAt,
});

/** The 409 the button answers, as the page and Claude read it. */
async function refusal(act: Promise<unknown>) {
  const error = await act.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe('Publish', () => {
  it.each(['running', 'published', 'completed', 'archived'])(
    'refuses an Event that is %s, and writes nothing',
    async (status) => {
      const { db, service } = setup({ rows: [row(status, '2026-09-01T00:00:00Z')] });
      expect(await refusal(service.publishEvent(EVENT, 'u'))).toEqual({
        code: 'event_status_changed',
        message: `This Event is ${status} now: it cannot be published from here.`,
        status,
        to: 'published',
      });
      expect(writesTo(db, 'events')).toEqual([]);
    },
  );

  it('publishes a draft, and its write matches only a draft', async () => {
    const { db, service } = setup({ rows: [row('draft')] });
    await expect(service.publishEvent(EVENT, 'u')).resolves.toMatchObject({ id: EVENT });
    const [write] = writesTo(db, 'events');
    expect(write!.row).toMatchObject({ status: 'published' });
    expect(filtersFor(db.from, 'events', 'eq')).toEqual([
      ['id', EVENT],
      ['id', EVENT],
      ['status', 'draft'],
    ]);
  });

  it('publishes a draft published once before: both writes match only a draft', async () => {
    const { db, service } = setup({ rows: [row('draft', '2026-09-01T00:00:00Z')] });
    await expect(service.publishEvent(EVENT, 'u')).resolves.toMatchObject({ id: EVENT });
    // The read, the compare-and-set (no row: stamped before), then the plain write.
    expect(filtersFor(db.from, 'events', 'eq')).toEqual([
      ['id', EVENT],
      ['id', EVENT],
      ['status', 'draft'],
      ['id', EVENT],
      ['status', 'draft'],
    ]);
    expect(
      writesTo(db, 'events').map((write) => (write.row as { status?: unknown }).status),
    ).toEqual(['published', 'published']);
  });

  it('refuses when the Event starts between the read and the write, with the status now', async () => {
    // Canned, in call order: the read (a draft), the compare-and-set and the plain write (no row:
    // it left draft meanwhile), then the read again of its status.
    const { db, service } = setup([
      { data: row('draft', '2026-09-01T00:00:00Z'), error: null },
      { data: null, error: null },
      { data: null, error: null },
      { data: { status: 'running' }, error: null },
    ]);
    expect(await refusal(service.publishEvent(EVENT, 'u'))).toMatchObject({
      code: 'event_status_changed',
      message: 'This Event is running now: it cannot be published from here.',
      status: 'running',
    });
    expect(filtersFor(db.from, 'events', 'eq').slice(3)).toEqual([
      ['id', EVENT],
      ['status', 'draft'],
      ['id', EVENT],
    ]);
    expect(selectsFor(db.from, 'events')[3]).toBe('status');
  });
});

describe('Unpublish', () => {
  it('puts a published Event back to draft, and its write matches only a published one', async () => {
    const { db, service } = setup({ rows: [row('published', '2026-09-01T00:00:00Z')] });
    await expect(service.unpublishEvent(EVENT, 'u')).resolves.toMatchObject({ id: EVENT });
    expect(
      writesTo(db, 'events').map((write) => (write.row as { status?: unknown }).status),
    ).toEqual(['draft']);
    expect(filtersFor(db.from, 'events', 'eq')).toEqual([
      ['id', EVENT],
      ['id', EVENT],
      ['status', 'published'],
    ]);
  });

  it.each(['running', 'draft', 'completed'])(
    'refuses an Event that is %s, and writes nothing',
    async (status) => {
      const { db, service } = setup({ rows: [row(status)] });
      expect(await refusal(service.unpublishEvent(EVENT, 'u'))).toMatchObject({
        code: 'event_status_changed',
        message: `This Event is ${status} now: it cannot be set back to draft from here.`,
        status,
        to: 'draft',
      });
      expect(writesTo(db, 'events')).toEqual([]);
    },
  );

  it('refuses when the Event starts between the read and the write', async () => {
    const { service } = setup([
      { data: row('published'), error: null },
      { data: null, error: null },
      { data: { status: 'running' }, error: null },
    ]);
    expect(await refusal(service.unpublishEvent(EVENT, 'u'))).toMatchObject({
      message: 'This Event is running now: it cannot be set back to draft from here.',
    });
  });
});
