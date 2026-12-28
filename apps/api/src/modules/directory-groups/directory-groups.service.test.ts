/**
 * directory-groups.service.test.ts
 *
 * Covers the bits with real logic:
 *   ✓ compact stats win-rate derivation (rounding + div-by-zero → null)
 *   ✓ duplicate group name → ConflictException (23505 mapping); any other failure in our words
 *   (reachability, privacy and failed reads: directory-groups.privacy.test.ts)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { OwnWordsError } from '../../common/log-reason';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import { MemberStatsService } from './member-stats.service';
import { DirectoryGroupsService } from './directory-groups.service';

function makeChain(result: unknown) {
  const chain: Record<string, unknown> = {
    maybeSingle: vi.fn().mockResolvedValue(result),
    single: vi.fn().mockResolvedValue(result),
  };
  for (const key of ['select', 'eq', 'in', 'is', 'order', 'insert', 'update', 'delete', 'upsert']) {
    chain[key] = vi.fn().mockReturnValue(chain);
  }
  return chain;
}

describe('MemberStatsService.getCompactStats', () => {
  const rpc = vi.fn();
  const from = vi.fn();
  const supabase = { service: { rpc, from } };
  let service: MemberStatsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new MemberStatsService(supabase as never);
  });

  it('derives integer win-rate and keeps wins/losses/events', async () => {
    rpc.mockResolvedValue({
      data: [{ global_person_id: 'a', matches: 4, wins: 3, losses: 1, events_attended: 2 }],
      error: null,
    });
    const map = await service.getCompactStats(['a']);
    expect(map.get('a')).toEqual({
      matches: 4,
      wins: 3,
      losses: 1,
      winRate: 75,
      eventsAttended: 2,
    });
  });

  it('returns winRate null for a fighter with no matches (no div-by-zero)', async () => {
    rpc.mockResolvedValue({
      data: [{ global_person_id: 'b', matches: 0, wins: 0, losses: 0, events_attended: 0 }],
      error: null,
    });
    const map = await service.getCompactStats(['b']);
    expect(map.get('b')?.winRate).toBeNull();
  });

  it('skips the RPC entirely for an empty id list', async () => {
    const map = await service.getCompactStats([]);
    expect(map.size).toBe(0);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('DirectoryGroupsService', () => {
  const from = vi.fn();
  const rpc = vi.fn();
  const supabase = { service: { from, rpc } };
  const memberStats = {
    getCompactStats: vi.fn().mockResolvedValue(new Map()),
    getFavoriteWeapons: vi.fn().mockResolvedValue(new Map()),
  };
  const follows = { countFollowStateForGlobalPersons: vi.fn().mockResolvedValue(new Map()) };
  let service: DirectoryGroupsService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new DirectoryGroupsService(supabase as never, memberStats as never, follows as never);
  });

  it('renames nothing when the members cannot be counted: a saved name is never an error', async () => {
    quietFailedCalls();
    const groups = makeChain({ data: { id: 'g-1', owner_user_id: 'user-1' }, error: null });
    const members = Object.assign(Promise.resolve({ count: null, error: { code: '57014' } }), {});
    from.mockImplementation((table: string) =>
      table === 'directory_groups' ? groups : { select: () => ({ eq: () => members }) },
    );
    await expect(service.renameGroup('user-1', 'g-1', { name: 'Rivals' })).rejects.toThrow(
      OwnWordsError,
    );
    expect(groups['update']).not.toHaveBeenCalled();
  });

  it('maps a duplicate-name unique violation to ConflictException', async () => {
    from.mockReturnValue(
      makeChain({ data: null, error: { code: '23505', message: 'duplicate key' } }),
    );
    await expect(service.createGroup('user-1', 'Rivals')).rejects.toThrow(ConflictException);
  });

  /**
   * The screen reads any 409 as "name in use" (web-public `useDirectoryGroups.ts`), so only a
   * unique violation may answer one. Any other failure answers in our words.
   */
  it('answers "name in use" for a unique violation only, read from its code', async () => {
    quietFailedCalls();
    from.mockReturnValue(makeChain({ data: null, error: { code: '23505', message: 'x' } }));
    await expect(service.createGroup('user-1', 'Rivals')).rejects.toMatchObject({
      status: 409,
      response: { message: 'group_name_in_use' },
    });

    from.mockReturnValue(makeChain({ data: null, error: { code: '23514', message: 'x' } }));
    await expect(service.createGroup('user-1', 'Rivals')).rejects.toMatchObject({
      status: 400,
      response: { code: 'database_refused', message: 'The database refused this request.' },
    });

    from.mockReturnValue(makeChain({ data: null, error: { message: 'fetch failed' } }));
    const fault = service.createGroup('user-1', 'Rivals');
    await expect(fault).rejects.toBeInstanceOf(OwnWordsError);
    await expect(fault).rejects.toThrow('the write of directory_groups: no code');
  });

  it("names the members' table when adding a member fails", async () => {
    quietFailedCalls();
    from.mockImplementation((table: string) => {
      if (table === 'directory_groups') return makeChain({ data: { id: 'g-1' }, error: null });
      if (table === 'global_persons') {
        return makeChain({ data: { id: 'gp-1', deleted_at: null }, error: null });
      }
      // The members' upsert is awaited as it is: its answer is the builder's own.
      return { upsert: vi.fn().mockResolvedValue({ error: { message: 'fetch failed' } }) };
    });
    const fault = service.addMember('user-1', 'g-1', { globalPersonId: 'gp-1' });
    await expect(fault).rejects.toBeInstanceOf(OwnWordsError);
    await expect(fault).rejects.toThrow('the write of directory_group_members: no code');
  });
});
