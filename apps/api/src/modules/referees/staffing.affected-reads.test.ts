/**
 * An organiser saves the referee slots of a Tournament (ruling 1159). Before it writes, the save
 * reads the Pools and the bouts of the Tournament's phases to find the duties the new slots would
 * cancel. A database blip on either read once read as "no Pools" or "no bouts": nothing seemed
 * affected, so the save went ahead and left duties the new slots cannot hold. A failed read is
 * now a fault (a 500 in our words), and the save writes nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { OwnWordsError } from '../../common/log-reason';
import { mockSupabase, type ChainResult } from '../../common/testing/supabase-chain';
import { quietFailedCalls } from '../../common/testing/quiet-failed-calls';
import type { StaffingConfigPayloadDto } from './dto/staffing.dto';
import { StaffingService } from './staffing.service';

const slots = [{ index: 1, displayName: null, allowedSkillIds: ['arbitre_declarant'] }];
const PAYLOAD: StaffingConfigPayloadDto = { pool: slots, bracket: slots, finals: slots };
const FAILED: ChainResult = { data: null, error: { message: 'fetch failed' } };
const NONE: ChainResult = { data: [], error: null };

function save(pools: ChainResult, matches: ChainResult) {
  const db = mockSupabase({
    tournaments: { data: { id: 't-1', event_id: 'e-1' }, error: null },
    events: { data: { id: 'e-1', organization_id: 'org-1' }, error: null },
    phases: { data: [{ id: 'phase-pool', type: 'pool' }], error: null },
    pools,
    matches,
    // What the save writes once the reads found nothing affected.
    tournament_slot_config: NONE,
  });
  const orgs = { assertOrgRole: vi.fn().mockResolvedValue(undefined) };
  const service = new StaffingService(db as never, orgs as never);
  return { db, answer: service.putTournamentConfig('t-1', PAYLOAD, 'u-1') };
}

beforeEach(() => {
  quietFailedCalls();
});

describe('a save of the referee slots whose read of the Pools or bouts fails (ruling 1159)', () => {
  it('a failed read of the Pools is a fault, and nothing is written', async () => {
    const { db, answer } = save(FAILED, NONE);
    await expect(answer).rejects.toBeInstanceOf(OwnWordsError);
    await expect(answer).rejects.toThrow('the read of pools: no code');
    expect(db.writes).toEqual([]);
  });

  it('a failed read of the bouts is a fault, and nothing is written', async () => {
    const { db, answer } = save(NONE, { data: null, error: { message: 'x', code: '57014' } });
    await expect(answer).rejects.toThrow(
      new OwnWordsError('the read of matches: query_canceled (57014)'),
    );
    expect(db.writes).toEqual([]);
  });
});
