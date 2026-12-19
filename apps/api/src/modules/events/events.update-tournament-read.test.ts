/**
 * The settings save of a Tournament reads its row first (`updateTournament`). A read that fails is
 * a server fault, never "Tournament not found": the page would tell Marie her Longsword Open is
 * gone. Its words never repeat the database's, and nothing is written (review of S5a, m3).
 */
import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { mockSupabase, writesTo } from '../../common/testing/supabase-chain';
import { EventsService } from './events.service';

describe("A Tournament's settings save", () => {
  it('throws when its first read fails: never "no such Tournament", and nothing is written', async () => {
    const db = mockSupabase({
      events: { rows: [{ id: 'e-lyon', organization_id: 'org-a', status: 'published' }] },
      tournaments: [{ data: null, error: { message: 'connection lost' } }],
    });
    const service = new EventsService(
      db as never,
      { assertOrgRole: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never,
      {} as never,
    );

    const error = await service
      .updateTournament('t-longsword', { name: 'Longsword Open Feder' }, 'u')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(NotFoundException);
    expect(String((error as Error).message)).not.toContain('connection lost');
    expect(writesTo(db, 'tournaments')).toEqual([]);
  });
});
