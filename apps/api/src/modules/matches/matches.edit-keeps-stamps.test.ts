import { describe, expect, it, vi } from 'vitest';
import {
  mockSupabase,
  queriedTables,
  selectsFor,
  writesTo,
} from '../../common/testing/supabase-chain';
import { EditExchangeDto } from './dto/matches.dto';
import { MatchesService } from './matches.service';

/**
 * Ruling 1178: Anna's clean hit is corrected into an afterblow. A correction changes the value,
 * never who was on, so the replacement takes the four stamp columns of the hit it replaces. Who was
 * on is fixed by a void and a new hit, so the edit's body takes no stamp.
 */
const EDIT = {
  type: 'afterblow',
  firstStrikerColor: 'red',
  firstStrikeValue: 2,
  afterblowValue: 1,
};

async function replacementOf(stamps: Record<string, unknown>, edit: object = EDIT) {
  const hit = {
    id: 'ex-1',
    match_id: 'm1',
    sequence: 3,
    round_number: 1,
    voided: false,
    ...stamps,
  };
  const db = mockSupabase({
    exchanges: { rows: [hit], returning: { id: 'ex-2' } },
    matches: { rows: [{ id: 'm1', locked_at: null, match_rules: { ruleset_config: {} } }] },
  });
  const scoring = {
    recomputeMatchScore: vi.fn().mockResolvedValue({ redScore: 2, blueScore: 1 }),
    assertCorrectionLands: vi.fn().mockResolvedValue(undefined),
  };
  const service = new MatchesService(
    db as never,
    scoring as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await service.editExchange('ex-1', edit as never);

  // The whole hit is read, its stamps with it.
  expect(selectsFor(db.from, 'exchanges')[0]).toBe('*');
  expect(queriedTables(db.from)).not.toContain('team_slots');
  return writesTo(db, 'exchanges').find(({ op }) => op === 'insert')?.row;
}

describe('the edit of a hit keeps who was on', () => {
  it('the replacement has the four stamp columns of the hit it replaces', async () => {
    const stamps = {
      red_team_slot_id: 'row-anna',
      red_position: 1,
      blue_team_slot_id: null,
      blue_position: 3,
    };

    expect(await replacementOf(stamps)).toMatchObject({
      type: 'afterblow',
      corrected_exchange_id: 'ex-1',
      ...stamps,
    });
    // Each its own column: blue named, red a number only.
    const swapped = {
      red_team_slot_id: null,
      red_position: 2,
      blue_team_slot_id: 'row-marc',
      blue_position: 4,
    };
    expect(await replacementOf(swapped)).toMatchObject(swapped);
  });

  it('a hit with no stamp is replaced by one with none', async () => {
    expect(await replacementOf({})).toMatchObject({
      red_team_slot_id: null,
      red_position: null,
      blue_team_slot_id: null,
      blue_position: null,
    });
  });

  it.each(['redStamp', 'blueStamp'])('a body with %s is refused', (key) => {
    expect(EditExchangeDto.schema.safeParse(EDIT).success).toBe(true);
    const stamped = { ...EDIT, [key]: { teamSlotId: null, position: 1 } };
    expect(EditExchangeDto.schema.safeParse(stamped).success).toBe(false);
  });
});

describe('the targets of an edited hit (0374)', () => {
  const HIT = {
    type: 'afterblow',
    first_striker_color: 'red',
    first_strike_value: 2,
    afterblow_value: 1,
    first_strike_target: 'Head',
    afterblow_target: 'Limb',
  };
  const NAMES = { first_strike_target: 'Head', afterblow_target: 'Limb' };
  const NONE = { first_strike_target: null, afterblow_target: null };

  it('are kept while its blows stay the same', async () => {
    expect(await replacementOf(HIT)).toMatchObject(NAMES);
  });

  it.each([
    ['another striker', { ...EDIT, firstStrikerColor: 'blue' }],
    ['another value', { ...EDIT, firstStrikeValue: 3 }],
    ['another afterblow', { ...EDIT, afterblowValue: 2 }],
    ['no exchange', { type: 'no_exchange', noExchangeReason: 'other' }],
  ])('are dropped with %s: the button never named that hit', async (_, edit) => {
    expect(await replacementOf(HIT, edit)).toMatchObject(NONE);
  });
});
