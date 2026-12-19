/**
 * A Tournament's Publish and Unpublish write only from the status the switch allows (slice S5,
 * ruling 1059.7, the Event's rule since S3). Marie opened the Lyon Open's page while its Longsword
 * Open was a draft. The Longsword Open started meanwhile. Her Publish must not set it back to
 * published, and Claude's Apply, which reads the Tournament and then writes, must not either when
 * it starts between the two.
 */
import { ConflictException, NotFoundException } from '@nestjs/common';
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
const LONGSWORD = 't-longsword';

function setup(tournaments: TableSeed) {
  const db = mockSupabase({
    events: { rows: [{ id: EVENT, organization_id: 'org-a', status: 'published' }] },
    tournaments,
  });
  const lockedDutiesPublished = vi.fn();
  const service = new EventsService(
    db as never,
    { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
    { lockedDutiesPublished, resultsPublished: vi.fn() } as never,
    {} as never,
  );
  return { db, service, lockedDutiesPublished };
}

const row = (status: string) => ({ id: LONGSWORD, event_id: EVENT, status });

/** The 409 the button answers, as the page and Claude read it. */
async function refusal(act: Promise<unknown>) {
  const error = await act.catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe("A Tournament's Publish", () => {
  it.each(['running', 'published', 'completed', 'archived'])(
    'refuses a Tournament that is %s, and writes nothing',
    async (status) => {
      const { db, service } = setup({ rows: [row(status)] });
      expect(await refusal(service.publishTournament(LONGSWORD, 'u'))).toEqual({
        code: 'tournament_status_changed',
        message: `This Tournament is ${status} now: it cannot be published from here.`,
        status,
        to: 'published',
      });
      expect(writesTo(db, 'tournaments')).toEqual([]);
    },
  );

  it('publishes a draft: its write matches only a draft, and the lock messages go out', async () => {
    const { db, service, lockedDutiesPublished } = setup({ rows: [row('draft')] });
    await expect(service.publishTournament(LONGSWORD, 'u')).resolves.toMatchObject({
      id: LONGSWORD,
    });
    expect(writesTo(db, 'tournaments').map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'published' }),
    ]);
    expect(selectsFor(db.from, 'tournaments')).toEqual(['id, event_id, status', '*']);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([
      ['id', LONGSWORD],
      ['id', LONGSWORD],
      ['status', 'draft'],
    ]);
    expect(lockedDutiesPublished).toHaveBeenCalledWith(EVENT, LONGSWORD);
  });

  it('refuses when the Tournament starts between the read and the write, with the status now', async () => {
    // Canned, in call order: the read (a draft), the write (no row: it left draft meanwhile),
    // then the read again of its status.
    const { db, service, lockedDutiesPublished } = setup([
      { data: row('draft'), error: null },
      { data: null, error: null },
      { data: { status: 'running' }, error: null },
    ]);
    expect(await refusal(service.publishTournament(LONGSWORD, 'u'))).toEqual({
      code: 'tournament_status_changed',
      message: 'This Tournament is running now: it cannot be published from here.',
      status: 'running',
      to: 'published',
    });
    expect(selectsFor(db.from, 'tournaments')[2]).toBe('status');
    expect(filtersFor(db.from, 'tournaments', 'eq').slice(3)).toEqual([['id', LONGSWORD]]);
    expect(lockedDutiesPublished).not.toHaveBeenCalled();
  });

  it('throws when the read fails: never "no such Tournament", and nothing is written', async () => {
    const { db, service } = setup([{ data: null, error: { message: 'connection lost' } }]);
    const error = await service.publishTournament(LONGSWORD, 'u').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotFoundException);
    expect(String((error as Error).message)).not.toContain('connection lost');
    expect(writesTo(db, 'tournaments')).toEqual([]);
  });
});

describe("A Tournament's Unpublish", () => {
  it('puts a published Tournament back to draft: its write matches only a published one', async () => {
    const { db, service } = setup({ rows: [row('published')] });
    await expect(service.unpublishTournament(LONGSWORD, 'u')).resolves.toMatchObject({
      id: LONGSWORD,
    });
    expect(writesTo(db, 'tournaments').map((write) => write.row)).toEqual([
      expect.objectContaining({ status: 'draft' }),
    ]);
    expect(filtersFor(db.from, 'tournaments', 'eq')).toEqual([
      ['id', LONGSWORD],
      ['id', LONGSWORD],
      ['status', 'published'],
    ]);
  });

  it.each(['running', 'draft', 'completed'])(
    'refuses a Tournament that is %s, and writes nothing',
    async (status) => {
      const { db, service } = setup({ rows: [row(status)] });
      expect(await refusal(service.unpublishTournament(LONGSWORD, 'u'))).toEqual({
        code: 'tournament_status_changed',
        message: `This Tournament is ${status} now: it cannot be set back to draft from here.`,
        status,
        to: 'draft',
      });
      expect(writesTo(db, 'tournaments')).toEqual([]);
    },
  );
});
